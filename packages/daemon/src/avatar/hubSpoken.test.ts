import { beforeEach, describe, expect, it, vi } from 'vitest';

const log = vi.hoisted(() => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock('../core/logger.js', () => ({ logger: { ...log, child: () => log } }));

import { AvatarHub } from './hub.js';
import { AvatarChannel } from './avatarChannel.js';
import { EventBus } from '../core/eventBus.js';
import type { DaemonEvent } from '../core/events.js';
import { SPOKEN_PHRASE_MAX_CHARS, SPOKEN_UTTERANCE_TOPIC, type SpokenUtterance } from '../voice/utterance.js';
// The renderer's own chunker, shared through contracts: the daemon and the renderer split a line the same way.
import { chunkForSynthesis } from '@nakama/contracts/ttsChunker';

let bus: EventBus, spoken: SpokenUtterance[], hub: AvatarHub, channel: AvatarChannel, sayIds: string[], sayTexts: string[];

beforeEach(() => {
  vi.clearAllMocks();
  bus = new EventBus();
  spoken = [];
  bus.subscribe((e: DaemonEvent) => { if (e.type === SPOKEN_UTTERANCE_TOPIC) spoken.push(e); });
  hub = new AvatarHub({ bus });
  channel = new AvatarChannel({ send: (cmd) => hub.broadcast(cmd) });
  hub.attachChannel(channel);
  sayIds = [];
  sayTexts = [];
  hub.addClient((msg) => { const c = JSON.parse(msg); if (c.cmd === 'say') { sayIds.push(c.sayId); sayTexts.push(c.text); } });
});

/** The phrases the renderer hands to Pocket and reports: the same split as `ui/src/avatar/speech/voice.ts` `speak`. */
const phrasesFor = (line: string): string[] =>
  chunkForSynthesis(line.trim(), { maxChars: 600 }).flatMap((part) => part.match(/[\s\S]{1,700}/g) || []);

/** A line said for real: the hub sanitizes and sends it, the renderer splits what it was sent and reports each phrase. */
const speak = (line: string): void => {
  hub.send({ v: 1, cmd: 'say', text: line }, { personaId: 'tovar', source: 'conversation' });
  phrasesFor(sayTexts.at(-1)!).forEach((phrase, index) => report(sayIds.at(-1)!, index, phrase.replace(/\s+/g, ' ').trim()));
};

/** The reason on the one debug line a dropped phrase leaves. */
const dropReasons = (): unknown[] => log.debug.mock.calls
  .filter((c) => c[1] === 'spoken phrase dropped')
  .map((c) => (c[0] as { reason: unknown }).reason);

/** One renderer's per-phrase report, as useAvatarStage forwards it. */
const report = (id: string, index: number, text: string, startedAt = 1000 + index * 2000, extra: object = {}) =>
  hub.onTelemetry(JSON.stringify({ v: 1, evt: 'sayPhrase', id, index, text, startedAt, ...extra }));

const reply = 'Going great. Chat is lively today!';

describe('spoken.utterance — the hub emits once per phrase heard', () => {
  it('one event per phrase with two audio renderers reporting the same phrases', () => {
    hub.send({ v: 1, cmd: 'say', text: reply }, { personaId: 'tovar', source: 'conversation' });
    const id = sayIds[0]!;
    for (const _renderer of ['obs-a', 'obs-b']) {
      report(id, 0, 'Going great.');
      report(id, 1, 'Chat is lively today!', 3000, { endedAt: 4500 });
    }
    expect(spoken).toEqual([
      { type: 'spoken.utterance', personaId: 'tovar', replyId: id, phraseIndex: 0, text: 'Going great.', startedAt: 1000, source: 'conversation' },
      { type: 'spoken.utterance', personaId: 'tovar', replyId: id, phraseIndex: 1, text: 'Chat is lively today!', startedAt: 3000, endedAt: 4500, source: 'conversation' },
    ]);
    channel.dispose();
  });

  it('a stale report from a superseded say is dropped', () => {
    // The new line contains the old one's words, so only the id can tell them apart.
    hub.send({ v: 1, cmd: 'say', text: 'Hello there' }, { personaId: 'tovar', source: 'chat' });
    hub.send({ v: 1, cmd: 'say', text: 'Hello there friends' }, { personaId: 'tovar', source: 'chat' });
    const [first] = sayIds;
    hub.onTelemetry(JSON.stringify({ v: 1, evt: 'sayDone', id: first }));
    const second = sayIds[1]!;
    report(first!, 0, 'Hello there'); // a late renderer, still on the old line
    report(second, 0, 'Hello there friends');
    expect(spoken.map((e) => [e.replyId, e.text])).toEqual([[second, 'Hello there friends']]);
    channel.dispose();
  });

  it('after silence nothing from the cut line is emitted', () => {
    hub.send({ v: 1, cmd: 'say', text: reply }, { personaId: 'tovar', source: 'alert' });
    hub.send({ v: 1, cmd: 'silence' });
    report(sayIds[0]!, 0, 'Going great.');
    expect(spoken).toEqual([]);
    channel.dispose();
  });

  it('refuses a phrase the say never contained, a malformed report, and a say with no persona', () => {
    hub.send({ v: 1, cmd: 'say', text: reply }, { personaId: 'tovar', source: 'conversation' });
    const id = sayIds[0]!;
    report(id, 0, 'Buy cheap followers at example.com'); // forged subtitle
    report(id, -1, 'Going great.');
    report(id, 0.5, 'Going great.');
    report(id, 0, 'Going great.', Number.NaN);
    report(id, 0, 'Going great.', 2000, { endedAt: 1000 });
    report(id, 0, '');
    expect(spoken).toEqual([]);
    hub.send({ v: 1, cmd: 'silence' });
    hub.send({ v: 1, cmd: 'say', text: 'a raw posted line' }); // the avatar command route: no birthplace
    report(sayIds[1]!, 0, 'a raw posted line');
    expect(spoken).toEqual([]);
    channel.dispose();
  });

  it('the text is matched against the say as sanitized for speech (what Pocket was handed)', () => {
    hub.send({ v: 1, cmd: 'say', text: '**Hello** there 😂' }, { personaId: 'tovar', source: 'chat' });
    report(sayIds[0]!, 0, 'Hello there');
    expect(spoken.map((e) => e.text)).toEqual(['Hello there']);
    channel.dispose();
  });
});

describe('spoken.utterance — a line said through the real chunker reaches the bus', () => {
  it.each([
    ['see twitch.tv/streamer now'],
    ['version v1.2 ok'],
    ['window.__x'],
    ['it costs 3.5 today'],
    ['plain'],
    ['cool_user_99'],
  ])('%s publishes one phrase, whole', (line) => {
    speak(line);
    expect(spoken.map((e) => e.text)).toEqual([line]);
    expect(dropReasons()).toEqual([]);
    channel.dispose();
  });

  it('the walk\'s own line publishes whole', () => {
    speak('Hello see twitch.tv/streamer now.');
    expect(spoken.map((e) => e.text)).toEqual(['Hello see twitch.tv/streamer now.']);
    channel.dispose();
  });

  it.each([
    ['what?no is one word here'],
    ['wow!cool is one word here'],
    ['wait…what is one word here'],
    ['it was 1,000 at 12:30 on a well-known map'],
  ])('other punctuation inside a word stays whole: %s', (line) => {
    speak(line);
    expect(spoken.map((e) => e.text)).toEqual([line]);
    channel.dispose();
  });

  it('a real multi-sentence line loses nothing', () => {
    const line = 'The first sentence is long enough to stand alone here. And the second one follows it closely, at twitch.tv/streamer!';
    speak(line);
    expect(spoken.length).toBeGreaterThan(1);
    expect(spoken.map((e) => e.text).join(' ')).toBe(line);
    expect(dropReasons()).toEqual([]);
    channel.dispose();
  });

  it('a line past the phrase cap, full of words a clause split could break, loses nothing', () => {
    // A single sentence over 600 characters takes the clause split, then the merge that rejoins with a space.
    const line = Array.from({ length: 60 }, (_, i) => `a well-known map at 12:30 for 1,000 viewers number ${i}`).join(', ');
    expect(line.length).toBeGreaterThan(600);
    speak(line);
    expect(spoken.map((e) => e.text).join(' ')).toBe(line);
    expect(dropReasons()).toEqual([]);
    channel.dispose();
  });

  it('a word past the 700-character guard is cut raw into phrases that are still in the line', () => {
    const word = 'x'.repeat(SPOKEN_PHRASE_MAX_CHARS + 200);
    speak(word);
    expect(spoken.map((e) => e.text.length)).toEqual([SPOKEN_PHRASE_MAX_CHARS, 200]);
    expect(spoken.map((e) => e.text).join('')).toBe(word);
    channel.dispose();
  });

  it('the sanitizer runs before the split, so a markdown line matches what the renderer was sent', () => {
    speak('**Look** at `twitch.tv/streamer` now 😂');
    expect(spoken.map((e) => e.text)).toEqual(['Look at twitch.tv/streamer now']);
    channel.dispose();
  });
});

describe('spoken.utterance — the containment check is a security property', () => {
  const line = 'see twitch.tv/streamer now';

  it('a phrase the line never contained publishes nothing', () => {
    hub.send({ v: 1, cmd: 'say', text: line }, { personaId: 'tovar', source: 'chat' });
    report(sayIds[0]!, 0, 'see twitch.tv/somebodyelse now');
    expect(spoken).toEqual([]);
    expect(dropReasons()).toEqual(['not-in-line']);
    channel.dispose();
  });

  it.each([
    ['a space the line does not have', 'see twitch. tv/streamer now'],
    ['a space the line has, removed', 'see twitch.tv/streamernow'],
  ])('a phrase that differs only in whitespace publishes nothing: %s', (_label, forged) => {
    hub.send({ v: 1, cmd: 'say', text: line }, { personaId: 'tovar', source: 'chat' });
    report(sayIds[0]!, 0, forged);
    expect(spoken).toEqual([]);
    expect(dropReasons()).toEqual(['not-in-line']);
    channel.dispose();
  });

  it('a run of whitespace counts as one space on both sides, and publishes as one', () => {
    hub.send({ v: 1, cmd: 'say', text: line }, { personaId: 'tovar', source: 'chat' });
    report(sayIds[0]!, 0, '  see \n twitch.tv/streamer\tnow ');
    expect(spoken.map((e) => e.text)).toEqual([line]);
    channel.dispose();
  });
});

describe('spoken.utterance — a dropped phrase leaves a trace', () => {
  const said = (text = 'Going great.'): string => {
    hub.send({ v: 1, cmd: 'say', text }, { personaId: 'tovar', source: 'chat' });
    return sayIds.at(-1)!;
  };

  it('names the reason for each drop, in one debug line each', () => {
    const id = said();
    report('s999', 0, 'Going great.');
    report(id, -1, 'Going great.');
    report(id, 0.5, 'Going great.');
    report(id, 0, '');
    report(id, 0, 'y'.repeat(SPOKEN_PHRASE_MAX_CHARS + 1));
    report(id, 0, 'Buy cheap followers');
    report(id, 0, 'Going great.', Number.NaN);
    report(id, 0, 'Going great.', 2000, { endedAt: 1000 });
    expect(dropReasons()).toEqual(['not-on-lane', 'bad-index', 'bad-index', 'no-text', 'too-long', 'not-in-line', 'bad-time', 'bad-time']);
    expect(spoken).toEqual([]);
    channel.dispose();
  });

  it('names a repeat from a second renderer, and a say with no persona', () => {
    const id = said();
    report(id, 0, 'Going great.');
    report(id, 0, 'Going great.');
    expect(dropReasons()).toEqual(['repeat']);
    expect(spoken.length).toBe(1);
    log.debug.mockClear();
    hub.send({ v: 1, cmd: 'silence' });
    hub.send({ v: 1, cmd: 'say', text: 'a raw posted line' });
    report(sayIds.at(-1)!, 0, 'a raw posted line');
    expect(dropReasons()).toEqual(['no-persona']);
    channel.dispose();
  });

  it('never writes the phrase\'s words to the log, at any level', () => {
    const id = said();
    report(id, 0, 'Buy cheap followers');
    const logged = JSON.stringify([log.info, log.debug, log.warn, log.error].flatMap((f) => f.mock.calls));
    expect(dropReasons()).toEqual(['not-in-line']);
    expect(logged).not.toContain('Buy cheap');
    channel.dispose();
  });

  it('a phrase that publishes leaves no drop line', () => {
    const id = said();
    report(id, 0, 'Going great.');
    expect(dropReasons()).toEqual([]);
    expect(spoken.length).toBe(1);
    channel.dispose();
  });
});
