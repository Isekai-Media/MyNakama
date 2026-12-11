/**
 * The tool guard's counts, kept where a seat can read them after the fact: in memory for the diagnostics route,
 * and in `<dataDir>/diagnostics/tool-guard.json` for anyone with no Nakama running (the gate ruling).
 * A count holds a CLI, a role, a persona, a reason and at most a tool's name. Never a reply's text.
 */
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attachToolGuardFile, TOOL_GUARD_EVENTS_KEPT, ToolGuardLedger, toolGuardPath } from './toolGuard.js';
import { diagnosticsToolGuardRoutes } from '../server/routes/diagnosticsToolGuard.js';

const refused = (cli = 'codex', role = 'chat') => ({ cli, role, personaId: 'host', kind: 'refused' as const, what: 'a helper agent call', call: 'collaboration.spawn_agent' });

describe('the ledger', () => {
  it('counts per CLI: refusals for both, dropped repaints for Claude', () => {
    const ledger = new ToolGuardLedger(() => 1_000);
    ledger.note(refused());
    ledger.note(refused('claude', 'data'));
    ledger.note({ cli: 'claude', role: 'chat', personaId: 'host', kind: 'repaint_dropped' });
    ledger.note({ cli: 'claude', role: 'chat', personaId: 'host', kind: 'repaint_dropped' });
    const snap = ledger.snapshot();
    expect(snap.run.counts).toEqual({ codex: { refused: 1, repaintsDropped: 0, recordsLeft: 0 }, claude: { refused: 1, repaintsDropped: 2, recordsLeft: 0 } });
    expect(snap.total).toEqual(snap.run.counts);
    expect(snap.updatedAt).toBe(new Date(1_000).toISOString());
  });

  it('keeps the last refusals, newest last and bounded, with what stopped them', () => {
    const ledger = new ToolGuardLedger(() => 2_000);
    for (let i = 0; i < TOOL_GUARD_EVENTS_KEPT + 5; i++) ledger.note({ ...refused(), personaId: `p${i}` });
    const { last } = ledger.snapshot();
    expect(last).toHaveLength(TOOL_GUARD_EVENTS_KEPT);
    expect(last.at(-1)).toEqual({ at: new Date(2_000).toISOString(), cli: 'codex', role: 'chat', personaId: `p${TOOL_GUARD_EVENTS_KEPT + 4}`, kind: 'refused', what: 'a helper agent call', call: 'collaboration.spawn_agent' });
    expect(ledger.snapshot().run.counts.codex!.refused).toBe(TOOL_GUARD_EVENTS_KEPT + 5);
  });

  it('RED (ruling 1): a record Nakama found and could not delete is counted per CLI, and not listed: it holds no text at all', () => {
    const ledger = new ToolGuardLedger(() => 2_500);
    ledger.note({ cli: 'codex', role: 'chat', personaId: 'host', kind: 'record_left' });
    ledger.note({ cli: 'codex', role: 'data', personaId: 'host', kind: 'record_left' });
    expect(ledger.snapshot().run.counts).toEqual({ codex: { refused: 0, repaintsDropped: 0, recordsLeft: 2 } });
    expect(ledger.snapshot().total).toEqual({ codex: { refused: 0, repaintsDropped: 0, recordsLeft: 2 } });
    expect(ledger.snapshot().last).toEqual([]);
    expect(ledger.snapshot().updatedAt).toBe(new Date(2_500).toISOString());
  });

  it('a file saved before records were counted reads as none left, and its other counts are kept', () => {
    const ledger = new ToolGuardLedger();
    ledger.restore({ total: { codex: { refused: 3, repaintsDropped: 0 } }, last: [] });
    expect(ledger.snapshot().total).toEqual({ codex: { refused: 3, repaintsDropped: 0, recordsLeft: 0 } });
    const bad = new ToolGuardLedger();
    bad.restore({ total: { codex: { refused: 3, repaintsDropped: 0, recordsLeft: 'some' } }, last: [] });
    expect(bad.snapshot().total).toEqual({});
  });

  it('a dropped repaint is counted and not listed: it is no refusal', () => {
    const ledger = new ToolGuardLedger();
    ledger.note({ cli: 'claude', role: 'chat', personaId: 'host', kind: 'repaint_dropped' });
    expect(ledger.snapshot().last).toEqual([]);
  });

  it('holds names only: a field longer or stranger than a name is cut to one', () => {
    const ledger = new ToolGuardLedger();
    ledger.note({ cli: 'codex', role: 'chat', personaId: 'host', kind: 'refused', what: 'x'.repeat(500), call: '<Reply>what chat said</Reply>' });
    const event = ledger.snapshot().last[0]!;
    expect(event.what!.length).toBeLessThanOrEqual(120);
    expect(event.call).toBe('Replywhatchatsaid.Reply'.replace('.', '')); // name characters only
  });

  it('totals carry over a restart; the run starts at nothing', () => {
    const before = new ToolGuardLedger(() => 3_000);
    before.note(refused()); before.note(refused());
    const after = new ToolGuardLedger(() => 4_000);
    after.restore(JSON.parse(JSON.stringify(before.snapshot())));
    expect(after.snapshot().run.counts).toEqual({});
    expect(after.snapshot().total).toEqual({ codex: { refused: 2, repaintsDropped: 0, recordsLeft: 0 } });
    expect(after.snapshot().last).toHaveLength(2);
    after.note(refused());
    expect(after.snapshot().total.codex!.refused).toBe(3);
    expect(after.snapshot().run.counts.codex!.refused).toBe(1);
  });

  it('a saved file that is broken, or made of anything but counts, is an empty history', () => {
    for (const saved of [null, 'x', 42, { total: 'no' }, { total: { codex: { refused: -1, repaintsDropped: 'many' } }, last: [{ at: 5 }, null, 'x'] }, { total: { __proto__: { refused: 1 } } }]) {
      const ledger = new ToolGuardLedger();
      ledger.restore(saved);
      expect(ledger.snapshot().total).toEqual({});
      expect(ledger.snapshot().last).toEqual([]);
    }
  });
});

describe('on disk', () => {
  let dataDir: string;
  beforeEach(async () => { dataDir = await mkdtemp(join(tmpdir(), 'nakama-tool-guard-')); });
  afterEach(async () => { await rm(dataDir, { recursive: true, force: true }); });
  const saved = async () => JSON.parse(await readFile(toolGuardPath(dataDir), 'utf8'));

  it('the file sits beside the load timeline', () => {
    expect(toolGuardPath(dataDir)).toBe(join(dataDir, 'diagnostics', 'tool-guard.json'));
  });

  it('every count is written when it happens, whole, with no byte-order mark', async () => {
    const ledger = new ToolGuardLedger(() => 5_000);
    const file = await attachToolGuardFile(ledger, dataDir, () => {});
    ledger.note(refused());
    await file.settled();
    const raw = await readFile(toolGuardPath(dataDir));
    expect(raw[0]).toBe('{'.charCodeAt(0));
    expect(await saved()).toEqual(JSON.parse(JSON.stringify(ledger.snapshot())));
    ledger.note(refused('claude'));
    await file.settled();
    expect((await saved()).total).toEqual({ codex: { refused: 1, repaintsDropped: 0, recordsLeft: 0 }, claude: { refused: 1, repaintsDropped: 0, recordsLeft: 0 } });
  });

  it('the file is there from the start, so "no refusals" reads as zero and not as a missing file', async () => {
    const file = await attachToolGuardFile(new ToolGuardLedger(() => 6_000), dataDir, () => {});
    await file.settled();
    expect(await saved()).toMatchObject({ total: {}, last: [], run: { counts: {} } });
  });

  it('the next start reads the totals back', async () => {
    const first = new ToolGuardLedger();
    const file = await attachToolGuardFile(first, dataDir, () => {});
    first.note(refused()); await file.settled();
    const second = new ToolGuardLedger();
    await (await attachToolGuardFile(second, dataDir, () => {})).settled();
    expect(second.snapshot().total).toEqual({ codex: { refused: 1, repaintsDropped: 0, recordsLeft: 0 } });
    expect(second.snapshot().run.counts).toEqual({});
  });

  it('a broken file is an empty history and never a failed start; a save that fails is reported, not thrown', async () => {
    await mkdir(join(dataDir, 'diagnostics'), { recursive: true });
    await writeFile(toolGuardPath(dataDir), '{not json', 'utf8');
    const ledger = new ToolGuardLedger();
    await attachToolGuardFile(ledger, dataDir, () => {});
    expect(ledger.snapshot().total).toEqual({});

    const onError = vi.fn();
    const blocked = new ToolGuardLedger();
    const nowhere = join(dataDir, 'a-file'); await writeFile(nowhere, 'x', 'utf8');
    const file = await attachToolGuardFile(blocked, nowhere, onError); // a file where the folder should be
    blocked.note(refused());
    await file.settled();
    expect(onError).toHaveBeenCalled();
    expect(blocked.snapshot().run.counts.codex!.refused).toBe(1);
  });
});

describe('the diagnostics route', () => {
  it('GET /api/diagnostics/tool-guard serves the counts while the daemon runs', async () => {
    const ledger = new ToolGuardLedger(() => 7_000);
    ledger.note(refused());
    ledger.note({ cli: 'claude', role: 'chat', personaId: 'host', kind: 'repaint_dropped' });
    const app = Fastify();
    await diagnosticsToolGuardRoutes(app, { ledger });
    try {
      const res = await app.inject('/api/diagnostics/tool-guard');
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual(JSON.parse(JSON.stringify(ledger.snapshot())));
      expect(res.json().run.counts).toEqual({ codex: { refused: 1, repaintsDropped: 0, recordsLeft: 0 }, claude: { refused: 0, repaintsDropped: 1, recordsLeft: 0 } });
    } finally { await app.close(); }
  });
});
