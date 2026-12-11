/** The adapters behind the shell and Overview: the daemon's words in, the kit's props out, with no React and no store. */
import { describe, expect, it } from 'vitest';
import type { DaemonHealth } from '../api/health.ts';
import { unknownObsScene, type ObsSceneSnapshot } from '../api/obsScenes.ts';
import { placeIssues, systemIssues, type IssuesInput } from './issues.ts';
import { connectionTiles, obsLink, streamerBotLink } from './links.ts';
import { heldPersona, PERSONA_CHOICES, personaChoices, POWER_PILL, powerState, pressTurnsOn } from './power.ts';

const health = (over: Partial<DaemonHealth> = {}): DaemonHealth => ({
  ok: true, version: '0.1.0', sbConnected: true, sbState: 'connected', personas: { total: 1, enabled: 0, running: 0 }, ...over,
});
const obs = (over: Partial<ObsSceneSnapshot> = {}): ObsSceneSnapshot => ({ ...unknownObsScene(), ...over });

describe('the links', () => {
  it('Streamer.bot and OBS are unknown until the daemon itself answers', () => {
    expect(streamerBotLink('connecting', null).state).toBe('unknown');
    expect(streamerBotLink('disconnected', health()).state).toBe('unknown');
    expect(obsLink('disconnected', obs({ state: 'connected' })).state).toBe('unknown');
    expect(obsLink('connected', null).state).toBe('unknown');
  });

  it("Streamer.bot carries the daemon's own word, reconnecting included", () => {
    expect(streamerBotLink('connected', health()).state).toBe('connected');
    expect(streamerBotLink('connected', health({ sbConnected: false, sbState: 'reconnecting' })).state).toBe('reconnecting');
    expect(streamerBotLink('connected', health({ sbConnected: false, sbState: 'disconnected' })).state).toBe('disconnected');
  });

  it('OBS not being open is idle and says so; a refused password or a wrong port is a broken link', () => {
    expect(obsLink('connected', obs({ state: 'connected' }))).toEqual({ state: 'connected' });
    expect(obsLink('connected', obs())).toEqual({ state: 'unknown' });
    expect(obsLink('connected', obs({ problem: 'unreachable' }))).toEqual({ state: 'unknown', stateLabel: 'Not open' });
    for (const problem of ['password-needed', 'password-wrong', 'not-obs'] as const) {
      expect(obsLink('connected', obs({ problem })).state, problem).toBe('disconnected');
    }
  });

  it('the strip is the app, Streamer.bot and OBS on a streamer install, and the app alone on a desktop one', () => {
    const input = { daemon: 'connected' as const, health: health(), obs: obs({ state: 'connected' }) };
    expect(connectionTiles({ ...input, streamer: true }).map((t) => [t.name, t.state])).toEqual([
      ['App', 'connected'], ['Streamer.bot', 'connected'], ['OBS', 'connected'],
    ]);
    expect(connectionTiles({ ...input, streamer: false }).map((t) => t.name)).toEqual(['App']);
    expect(connectionTiles({ ...input, streamer: false })[0]!.detail).toBe('Nakama daemon v0.1.0');
  });
});

describe('the system issues', () => {
  const base: IssuesInput = { daemon: 'connected', error: null, streamerBot: 'connected', obs: obs({ state: 'connected' }), streamer: true };

  it('nothing is wrong when every link is up, while the daemon is still connecting, or when something is simply off', () => {
    expect(systemIssues(base)).toEqual([]);
    expect(systemIssues({ ...base, daemon: 'connecting', streamerBot: 'unknown' })).toEqual([]);
    expect(systemIssues({ ...base, streamerBot: 'reconnecting' })).toEqual([]);
    expect(systemIssues({ ...base, obs: obs({ problem: 'unreachable' }) })).toEqual([]);
  });

  it('a daemon that is away is the only issue, in its own words, with nothing to press', () => {
    const issues = systemIssues({ ...base, daemon: 'disconnected', error: 'health 500', streamerBot: 'disconnected', obs: obs({ problem: 'password-wrong' }) });
    expect(issues.map((i) => i.id)).toEqual(['daemon']);
    expect(issues[0]!.detail).toContain('health 500');
    expect(issues[0]!.fix).toBeUndefined();
  });

  it('Streamer.bot down needs the person (with one fix); an OBS problem is worth a look; a desktop install reports neither', () => {
    const issues = systemIssues({ ...base, streamerBot: 'disconnected', obs: obs({ problem: 'password-needed' }) });
    expect(issues.map((i) => [i.id, i.severity])).toEqual([['streamer-bot', 'action'], ['obs', 'attention']]);
    expect(issues[0]!.fix).toEqual({ label: 'Set up', icon: 'link', to: '/settings/streamer' });
    expect(systemIssues({ ...base, streamer: false, streamerBot: 'disconnected', obs: obs({ problem: 'not-obs' }) })).toEqual([]);
  });

  it('one banner at most, the rest behind the bell, and no issue in both places', () => {
    const issues = systemIssues({ ...base, streamerBot: 'disconnected', obs: obs({ problem: 'password-wrong' }) });
    const own = { id: 'no-cli', severity: 'action' as const, title: 'No CLI', detail: 'A screen of its own.' };
    const placed = placeIssues([own, ...issues]);
    expect(placed.banner?.id).toBe('no-cli');
    expect(placed.notices.map((n) => n.id)).toEqual(['streamer-bot', 'obs']);
    expect(placed.notices.every((n) => !n.read && n.time === 'Now')).toBe(true);
    expect(placed.notices.some((n) => n.id === placed.banner!.id)).toBe(false);
  });

  it('an issue that is only worth a look never takes the banner; with no issue there is no banner and no notice', () => {
    const placed = placeIssues(systemIssues({ ...base, obs: obs({ problem: 'not-obs' }) }));
    expect(placed.banner).toBeNull();
    expect(placed.notices.map((n) => [n.id, n.severity])).toEqual([['obs', 'attention']]);
    expect(placeIssues([])).toEqual({ banner: null, notices: [] });
  });
});

describe('the power control', () => {
  const persona = (id: string, enabled = false) => ({ id, displayName: id.toUpperCase(), enabled });

  it("shows the daemon's state, off before it has said anything, and starting while a turn-on is on its way", () => {
    expect(powerState(undefined, false)).toBe('stopped');
    expect(powerState('running', false)).toBe('running');
    expect(powerState('error', false)).toBe('error');
    expect(powerState('stopped', true)).toBe('spawning');
    expect(POWER_PILL.stopped).toEqual({ tone: 'idle', label: 'Off' });
  });

  it('a press turns a running persona off and a stopped or failed one on', () => {
    expect(pressTurnsOn('running')).toBe(false);
    expect(pressTurnsOn('stopped')).toBe(true);
    expect(pressTurnsOn('error')).toBe(true);
  });

  it('holds the picked persona while it exists, else the running one, else the one that is on, else the first', () => {
    const byId = { a: persona('a'), b: persona('b', true), c: persona('c') };
    const order = ['a', 'b', 'c'];
    expect(heldPersona(order, byId, {}, 'c')).toBe('c');
    expect(heldPersona(order, byId, { c: { state: 'spawning' } }, null)).toBe('c');
    expect(heldPersona(order, byId, {}, null)).toBe('b');
    expect(heldPersona(order, byId, {}, 'gone')).toBe('b');
    expect(heldPersona(['a'], { a: persona('a') }, {}, null)).toBe('a');
    expect(heldPersona([], {}, {}, null)).toBeNull();
  });

  it('names a few personas to choose from, always with the held one among them', () => {
    const order = ['a', 'b', 'c', 'd', 'e', 'f'];
    const byId = Object.fromEntries(order.map((id) => [id, persona(id)]));
    expect(personaChoices(order, byId, 'a').map((c) => c.id)).toEqual(['a', 'b', 'c', 'd']);
    const withHeld = personaChoices(order, byId, 'f');
    expect(withHeld).toHaveLength(PERSONA_CHOICES);
    expect(withHeld.map((c) => c.id)).toContain('f');
    expect(personaChoices(['a'], byId, 'a')).toEqual([{ id: 'a', label: 'A' }]);
  });
});
