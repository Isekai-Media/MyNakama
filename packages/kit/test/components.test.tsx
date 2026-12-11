/** What each component promises, rendered to markup (no DOM, no daemon). */
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  ActionBanner, BroadcastBar, ChatLine, CompanionArt, FactList, RouteTag, Segmented, CompanionPresence, PRESENCE_POSE, ConnectionTile, EventRow, FilterChips, NotificationDrawer,
  PersonaCard, PowerControl, ReadinessChecklist, Slider, StatusDot, Toggle, companionArt, readinessOf, spoolUpSteps, SeatSpoolUp, seatSteps, COMPANION_IDS,
} from '../src/index.ts';
import { NOTICES, PERSONAS, READINESS, seatsAt } from '../gallery/sample.ts';

const html = (node: ReactElement) => renderToStaticMarkup(node);
const count = (s: string, re: RegExp) => (s.match(re) ?? []).length;

describe('the spool-up (held slice A)', () => {
  it('is Ready only once the voice has spoken, never when the seats check in', () => {
    expect(spoolUpSteps(['ready', 'ready'], 'waiting').map((s) => s.state)).toEqual(['done', 'done', 'active']);
    expect(spoolUpSteps(['ready', 'silent'], 'spoke').map((s) => s.state)).toEqual(['done', 'done', 'done']);
  });
  it('waits on the slowest seat, and is all pending while off', () => {
    expect(spoolUpSteps(['ready', 'starting'], 'waiting').map((s) => s.state)).toEqual(['active', 'pending', 'pending']);
    expect(spoolUpSteps(['briefed', 'ready'], 'waiting').map((s) => s.state)).toEqual(['done', 'active', 'pending']);
    expect(spoolUpSteps([], 'off').map((s) => s.state)).toEqual(['pending', 'pending', 'pending']);
    expect(spoolUpSteps(['ready'], 'spoke')[2]!.detail).toBe('when the voice speaks');
  });
  it('unheard (the voice never spoke, fix round): Ready anyway, saying the voice has not spoken', () => {
    const steps = spoolUpSteps(['ready', 'ready'], 'unheard');
    expect(steps.map((s) => s.state)).toEqual(['done', 'done', 'done']);
    expect(steps[2]!.detail).toBe('the voice has not spoken yet');
  });
});

describe('the per-seat spool-up (brain topology S3: Brain, Chat and Data Scientist each come up on their own)', () => {
  const states = (step: Parameters<typeof seatSteps>[0]['step'], voice: Parameters<typeof seatSteps>[1], waitsForVoice = false) =>
    seatSteps({ id: 's', label: 'S', step, waitsForVoice }, voice).map((s) => s.state);

  it('names the three steps 1 Briefed, 2 Check-in, 3 Ready', () => {
    expect(seatSteps({ id: 's', label: 'S', step: null }, 'waiting').map((s) => s.label)).toEqual(['Briefed', 'Check-in', 'Ready']);
  });
  it('walks starting → briefed → ready, one step at a time', () => {
    expect(states(null, 'waiting')).toEqual(['active', 'pending', 'pending']);
    expect(states('starting', 'waiting')).toEqual(['active', 'pending', 'pending']);
    expect(states('briefed', 'waiting')).toEqual(['done', 'active', 'pending']);
    expect(states('ready', 'waiting')).toEqual(['done', 'done', 'done']);
  });
  it('a seat that waits for the voice is Ready only once the voice spoke, or will not be heard', () => {
    expect(states('ready', 'waiting', true)).toEqual(['done', 'done', 'active']);
    expect(states('ready', 'spoke', true)).toEqual(['done', 'done', 'done']);
    expect(states('ready', 'unheard', true)).toEqual(['done', 'done', 'done']);
  });
  it('a silent seat fails its Ready; with the persona off every step is pending', () => {
    expect(states('silent', 'spoke')).toEqual(['done', 'done', 'failed']);
    expect(states('ready', 'off')).toEqual(['pending', 'pending', 'pending']);
  });
  it('shows one labelled row per seat', () => {
    const out = html(<SeatSpoolUp seats={seatsAt('ready', 'briefed', null)} voice="waiting" />);
    expect(count(out, /data-seat=/g)).toBe(3);
    for (const label of ['Brain', 'Chat', 'Data Scientist']) expect(out).toContain(`aria-label="${label} spool-up"`);
  });
});

describe('the persona card', () => {
  const p = PERSONAS[0]!;
  // 2026-11-23 (test round F1): one simple flow per persona, never a row per CLI. The per-seat rows are still
  // the kit's (`SeatSpoolUp`, pinned above); the Helpers card shows them.
  it('shows its start-up as ONE flow (Booting, Loading, Ready), whatever the number of CLIs behind it', () => {
    const out = html(<PersonaCard {...p} />);
    expect(out).not.toContain('data-kit="seat-spool-up"');
    expect(count(out, /data-kit="step-progress"/g)).toBe(1);
    for (const label of ['Booting', 'Loading', 'Ready']) expect(out).toContain(`>${label}<`);
    for (const seat of ['Brain', 'Chat', 'Data Scientist']) expect(out).not.toContain(`aria-label="${seat} spool-up"`);
    const five = html(<PersonaCard {...p} seats={[...p.seats, { id: 'x', label: 'Another', step: 'ready' }, { id: 'y', label: 'One more', step: 'ready' }]} />);
    expect(count(five, /data-kit="step-progress"/g)).toBe(1);
  });
  it('has one power control, Open CLI and the mic on the card, and no second On toggle', () => {
    const out = html(<PersonaCard {...p} />);
    expect(count(out, /data-kit="power-control"/g)).toBe(1);
    expect(out).toContain('Open CLI');
    expect(count(out, /role="switch"/g)).toBe(1);
    expect(out).toContain('aria-label="Mic for Tovar (sample)"');
    expect(out).toContain('data-kit="step-progress"');
  });
  it('shows its PersonaConfig-shaped facts', () => {
    const out = html(<PersonaCard {...p} />);
    expect(out).toContain('claude');
    expect(out).toContain('45s');
    expect(out).toContain('2 mentions');
  });
  // Phase 2 of the app's adoption: what the app's own card did, now the kit card's.
  it('one mention is one mention, and the mentions are the tooltip', () => {
    const out = html(<PersonaCard {...p} persona={{ ...p.persona, filters: { respondToMentions: ['tovar'] } }} />);
    expect(out).toContain('1 mention<');
    expect(html(<PersonaCard {...p} />)).toContain('title="tovar, dragon"');
  });
  it('names its pid while it runs, and never its id (a renamed persona would read as two names)', () => {
    expect(html(<PersonaCard {...p} pid={4242} />)).toContain('>pid 4242<');
    expect(html(<PersonaCard {...p} pid={4242} />)).not.toContain('tovar · pid');
    expect(html(<PersonaCard {...p} />)).not.toContain('pid');
  });
  it('has Delete only when the screen can delete', () => {
    expect(html(<PersonaCard {...p} />)).not.toContain('Delete');
    expect(html(<PersonaCard {...p} onDelete={() => undefined} />)).toContain('aria-label="Delete Tovar (sample)"');
  });
  it('says its line in the tone it is: a failure is an alert, anything else a status', () => {
    const failed = html(<PersonaCard {...p} detail="The CLI exited (code 1)." />);
    expect(failed).toMatch(/role="alert"[^>]*class="[^"]*text-action[^"]*">The CLI exited/);
    expect(html(<PersonaCard {...p} detail="Warming up…" detailTone="muted" />)).toMatch(/role="status"[^>]*class="[^"]*text-ink-muted[^"]*">Warming up…/);
    expect(html(<PersonaCard {...p} detail="Held up by data" detailTone="warning" />)).toMatch(/role="status"[^>]*class="[^"]*text-attention/);
  });
  it('a mic that cannot be used yet is disabled and says why; the power can be held', () => {
    const out = html(<PersonaCard {...p} micOn={false} micDisabled micHint="Start the persona before talking" powerDisabled />);
    expect(out).toMatch(/role="switch"[^>]*disabled=""/);
    expect(out).toContain('title="Start the persona before talking"');
    expect(out).toMatch(/data-kit="power-control"[^>]*>|disabled=""[^>]*data-kit="power-control"/);
    expect(html(<PowerControl state="running" disabled />)).toContain('disabled=""');
  });
});

describe('the power control', () => {
  it('says what a press does next and takes no press while spawning', () => {
    expect(html(<PowerControl state="stopped" />)).toContain('Start');
    expect(html(<PowerControl state="running" />)).toContain('Stop');
    expect(html(<PowerControl state="error" />)).toContain('Retry');
    const spawning = html(<PowerControl state="spawning" />);
    expect(spawning).toContain('disabled=""');
    expect(spawning).toContain('aria-busy="true"');
  });
});

describe('chat lines and their routes (held slice D)', () => {
  it('tags each line with its route and dims a dropped one', () => {
    const base = { displayName: 'A', platform: 'twitch' as const, message: 'hi', ts: 0 };
    expect(html(<ChatLine {...base} route="spoken" />)).toContain('Spoken');
    expect(html(<ChatLine {...base} route="held" reason="held_for_review" />)).toContain('title="held_for_review"');
    const dropped = html(<ChatLine {...base} route="dropped" />);
    expect(dropped).toContain('Dropped');
    expect(dropped).toContain('opacity-60');
  });
  it('tells posted from spoken, and names a hidden line', () => {
    expect(html(<RouteTag route="posted" />)).toContain('Posted');
    expect(html(<RouteTag route="spoken" />)).toContain('Spoken');
    expect(html(<RouteTag route="hidden" reason="Hidden from the desk" />)).toMatch(/title="Hidden from the desk"[\s\S]*Hidden/);
  });
  it('carries the answer, the line\'s flags and its own actions, all as text', () => {
    const base = { displayName: 'A', platform: 'kick' as const, message: '<img src=x>', ts: 0 };
    const out = html(<ChatLine {...base} route="posted" reply={{ by: 'Tovar', text: 'hello <b>' }} flags={['Bare link', 'Bot']}
      actions={<span data-probe="actions">x</span>} />);
    expect(out).toContain('Tovar'); expect(out).toContain('hello &lt;b&gt;'); expect(out).not.toContain('<img');
    expect(out).toContain('Bare link'); expect(out).toContain('Bot'); expect(out).toContain('data-probe="actions"');
    expect(html(<ChatLine {...base} route="seen" />)).not.toContain('data-kit="chat-reply"');
  });
});

describe('status and alerts', () => {
  it('the readiness verdict can never say Ready over a blocked dependency', () => {
    expect(readinessOf(READINESS).label).toBe('Not ready');
    expect(readinessOf(READINESS.map((i) => ({ ...i, state: 'ok' as const }))).label).toBe('Ready');
    expect(readinessOf([]).label).toBe('Nothing to check');
    expect(html(<ReadinessChecklist items={READINESS} />)).toContain('Not ready');
  });

  it('an action banner is an alert; attention and info are polite', () => {
    expect(html(<ActionBanner title="x" />)).toContain('role="alert"');
    expect(html(<ActionBanner tone="info" title="x" />)).toContain('role="status"');
  });

  it('the drawer puts new notices before earlier ones and has an empty state', () => {
    const out = html(<NotificationDrawer notices={NOTICES} />);
    expect(out.indexOf('New (2)')).toBeLessThan(out.indexOf('Earlier'));
    expect(html(<NotificationDrawer notices={[]} />)).toContain('All quiet');
  });

  it('an event row shows an unknown kind in its own word, and a test alert says so', () => {
    expect(html(<EventRow kind="hypetrain" user="u" platform="twitch" time="t" urgency="queued" />)).toContain('hypetrain');
    expect(html(<EventRow kind="raid" user="u" platform="twitch" time="t" urgency="now" test />)).toContain('Test');
    expect(html(<EventRow kind="raid" user="u" platform="twitch" time="t" />)).not.toMatch(/React now|Queued|Noted/);
  });

  it('links read in Nakama words, and the daemon dot keeps its three states', () => {
    expect(html(<ConnectionTile icon="link" name="SB" detail="d" state="reconnecting" />)).toContain('Reconnecting');
    expect(html(<StatusDot state="connected" />)).toContain('aria-label="connected"');
  });
});

describe('controls', () => {
  it('toggle, chips and the broadcast bar expose their state', () => {
    expect(html(<Toggle checked label="Quiet hours" />)).toContain('aria-checked="true"');
    expect(html(<Toggle checked={false} label="Mic" hint="Start the persona before talking" />)).toMatch(/<button[^>]*title="Start the persona before talking"/);
    expect(html(<FilterChips label="P" chips={[{ id: 'all', label: 'All' }, { id: 'kick', label: 'Kick' }]} value="kick" />)).toMatch(/aria-pressed="true"[^>]*>Kick/);
    const off = html(<BroadcastBar mode="off" output="here" talking={false} speaking={false} />);
    expect(count(off, /disabled=""/g)).toBe(3);
    expect(html(<BroadcastBar mode="muted" output="obs" talking={false} speaking />)).toContain('Muted');
    const unknown = html(<Segmented label="Voice output" choices={[{ id: 'here', label: 'Here' }, { id: 'obs', label: 'OBS' }]} value={null} isDefault={false} disabled onPick={() => {}} />);
    expect(unknown).not.toContain('aria-checked="true"'); expect(count(unknown, /disabled=""/g)).toBe(2);
  });
  it('a choice under a row that already says its name hides the visible label, keeping the accessible name (fix round)', () => {
    const out = html(<Segmented label="Theme" hideLabel choices={[{ id: 'dark', label: 'Dark' }]} value="dark" isDefault onPick={() => {}} />);
    expect(out).toContain('aria-label="Theme"'); expect(count(out, />Theme</g)).toBe(0);
    expect(count(html(<Segmented label="Theme" choices={[{ id: 'dark', label: 'Dark' }]} value="dark" isDefault onPick={() => {}} />), />Theme</g)).toBe(1);
  });
  it('a fact list says each fact in words, and an unknown one says so', () => {
    const out = html(<FactList items={[{ id: 'v', label: 'Version', value: '0.1.0' }, { id: 'c', label: 'Commit', value: 'unknown' }]} />);
    expect(out).toContain('data-kit="fact-list"'); expect(out).toMatch(/<dt[^>]*>Version<\/dt><dd[^>]*>0.1.0<\/dd>/);
    expect(out).toContain('>unknown</dd>');
  });
});

// The art files keep the names they had before the companion home (2026-12-07).
const ART_FILE: Record<string, string> = { dragon: 'dragon-upgraded', fox: 'darkfox' };

describe('the companion art slot', () => {
  it('knows the two shipped companions by id and shows each one its own picture for each pose', () => {
    expect(COMPANION_IDS).toEqual(['dragon', 'fox']);
    for (const id of COMPANION_IDS) {
      for (const pose of ['portrait', 'hero', 'resting'] as const) {
        const out = html(<CompanionArt companion={id} pose={pose} />);
        expect(out).toContain(`assets/companions/${ART_FILE[id]}-${pose}.webp`);
        expect(out).toContain(`alt="${companionArt(id)!.name}"`);
        expect(out).toContain('object-contain');
        expect(out).not.toContain('data-placeholder');
      }
    }
  });
  it('an unknown id draws the token placeholder with its id, never someone else\'s art', () => {
    const out = html(<CompanionArt companion="newcomer" />);
    expect(out).toContain('data-placeholder="true"');
    expect(out).toContain('newcomer');
    expect(out).not.toContain('<img');
  });
});

describe('the companion presence', () => {
  it('asleep is the resting pose and awake the hero', () => {
    expect(PRESENCE_POSE).toEqual({ asleep: 'resting', awake: 'hero' });
  });

  it('shows the resting pose while not running and the hero once it runs, for each shipped companion, in plain words', () => {
    for (const id of COMPANION_IDS) {
      const off = html(<CompanionPresence companion={id} awake={false} />);
      expect(off).toContain('data-presence="asleep"');
      expect(off).toContain(`assets/companions/${ART_FILE[id]}-resting.webp`);
      expect(off).toContain('>Asleep<');
      const on = html(<CompanionPresence companion={id} awake />);
      expect(on).toContain('data-presence="awake"');
      expect(on).toContain(`assets/companions/${ART_FILE[id]}-hero.webp`);
      expect(on).toContain('>Awake<');
      for (const out of [off, on]) expect(out).not.toMatch(/on air|off air/i);
    }
  });

  it('gets the placeholder for an unknown id, and never speaks of a fault', () => {
    const out = html(<CompanionPresence companion="newcomer" awake={false} />);
    expect(out).toContain('data-placeholder="true"');
    expect(out).not.toContain('<img');
    for (const awake of [false, true]) expect(html(<CompanionPresence companion="fox" awake={awake} />)).not.toMatch(/error|broken|action|attention|text-action|bg-action/i);
  });
});

describe('the slider', () => {
  it('follows the thumb through onChange and commits once on release, key-up or blur', () => {
    const moved: number[] = [];
    const saved: number[] = [];
    const label = Slider({ label: 'Size', value: 100, onChange: (v) => moved.push(v), onCommit: (v) => saved.push(v) }) as ReactElement<any>;
    const input = (label.props.children as ReactElement<any>[]).find((n) => n && n.type === 'input')!;
    input.props.onChange({ target: { value: '120' } });
    input.props.onChange({ target: { value: '140' } });
    expect(moved).toEqual([120, 140]);
    expect(saved).toEqual([]);
    input.props.onPointerUp({ currentTarget: { value: '140' } });
    input.props.onKeyUp({ currentTarget: { value: '145' } });
    input.props.onBlur({ currentTarget: { value: '145' } });
    expect(saved).toEqual([140, 145, 145]);
  });
});
