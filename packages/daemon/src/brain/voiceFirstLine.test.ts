/**
 * The Personas card's spool-up ends on the voice. `GET /api/brain/load` says `voice: waiting` from a real
 * On until the conversation voice's first line really starts playing (`spoken.utterance`, source `conversation`), then
 * `spoke`; `off` when the persona stops. The warm-up's own `ready` is not the signal: it fires when the greeting is
 * handed to the say path, before any audio.
 */
import { expect, it } from 'vitest';
import { EventBus } from '../core/eventBus.js';
import { VoiceFirstLine } from './voiceFirstLine.js';

const utterance = (personaId: string, source: string) =>
  ({ type: 'spoken.utterance', personaId, replyId: 'r1', phraseIndex: 0, text: 'Hello.', startedAt: 1, source }) as never;
const state = (personaId: string, s: string) => ({ type: 'persona.state', personaId, state: s }) as never;

function setup() {
  const bus = new EventBus();
  const voice = new VoiceFirstLine(bus);
  return { bus, voice };
}

it('is off before any On, and a line heard then changes nothing', () => {
  const { bus, voice } = setup();
  expect(voice.state()).toBe('off');
  bus.publish(utterance('tovar', 'conversation'));
  expect(voice.state()).toBe('off');
});

it('waits from a real On until the conversation voice of that persona speaks', () => {
  const { bus, voice } = setup();
  voice.on('tovar');
  expect(voice.state()).toBe('waiting');
  bus.publish(utterance('tovar', 'chat'));
  bus.publish(utterance('tovar', 'alert'));
  bus.publish(utterance('tovar', 'thought'));
  bus.publish(utterance('sable', 'conversation'));
  expect(voice.state()).toBe('waiting');
  bus.publish(utterance('tovar', 'conversation'));
  expect(voice.state()).toBe('spoke');
});

it('goes off when the persona stops or errors, and a new On waits again', () => {
  const { bus, voice } = setup();
  voice.on('tovar');
  bus.publish(utterance('tovar', 'conversation'));
  bus.publish(state('sable', 'stopped'));
  expect(voice.state()).toBe('spoke');
  bus.publish(state('tovar', 'stopped'));
  expect(voice.state()).toBe('off');
  voice.on('tovar');
  expect(voice.state()).toBe('waiting');
  bus.publish(state('tovar', 'error'));
  expect(voice.state()).toBe('off');
});

it('a running or spawning state does not end it', () => {
  const { bus, voice } = setup();
  voice.on('tovar');
  bus.publish(state('tovar', 'running'));
  bus.publish(state('tovar', 'spawning'));
  expect(voice.state()).toBe('waiting');
});

it('stops listening when disposed', () => {
  const { bus, voice } = setup();
  voice.on('tovar');
  voice.dispose();
  bus.publish(utterance('tovar', 'conversation'));
  expect(voice.state()).toBe('waiting');
});

// A warm-up that fails or speaks nowhere must not leave the card waiting for good.
it('silent: a warm-up that failed or spoke nowhere ends the wait (off) while the persona stays on', () => {
  const { bus, voice } = setup();
  voice.on('tovar');
  voice.silent('sable');
  expect(voice.state()).toBe('waiting');
  voice.silent('tovar');
  expect(voice.state()).toBe('off');
  bus.publish(utterance('tovar', 'conversation'));
  expect(voice.state()).toBe('off');
});

it('silent after the voice already spoke changes nothing', () => {
  const { bus, voice } = setup();
  voice.on('tovar');
  bus.publish(utterance('tovar', 'conversation'));
  voice.silent('tovar');
  expect(voice.state()).toBe('spoke');
});
