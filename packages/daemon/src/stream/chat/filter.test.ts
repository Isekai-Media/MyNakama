import { describe, expect, it } from 'vitest';
import { matches } from './filter.js';
import type { PersonaConfig } from '../../personas/types.js';
import type { ChatEvent } from './types.js';
import { defaultAvatarConfig } from '../../avatar/types.js';

function persona(overrides: Partial<PersonaConfig['filters']> = {}): PersonaConfig {
  return {
    id: 'tovar',
    name: 'Tovar',
    displayName: 'Tovar',
    color: '#8b5cf6',
    enabled: true,
    cli: { command: 'claude', args: [], cwd: null, env: {} },
    claudeMdPath: './CLAUDE.md',
    responseFormat: { openMarker: '🎤 Reply:', closeMarker: '🎤 End', skipMarker: '🎤 Skip:' },
    filters: {
      respondToMentions: ['@tovar', 'tovar'],
      respondToKeywords: [],
      respondToQuestions: false,
      ignorePrefixes: ['!'],
      ignoreSenders: ['StreamElements', 'Nightbot'],
      ...overrides,
    },
    cooldowns: { perPersonaSeconds: 45, perChatterSeconds: 120, globalCapPerHour: 30 },
    limits: { replyMaxChars: 400 },
    streamerBot: { replyActionName: 'Tovar Reply', messageArgName: 'message', prependName: true },
    memory: { personaMemoryEnabled: true, viewerMemoryEnabled: false },
    tts: { enabled: false },
    sprite: { enabled: false },
    commands: [],
    avatar: defaultAvatarConfig(),
  };
}

function chat(overrides: Partial<ChatEvent> = {}): ChatEvent {
  return {
    id: 'c1',
    ts: 0,
    platform: 'twitch',
    username: 'animefan42',
    displayName: 'AnimeFan42',
    message: 'hello',
    ...overrides,
  };
}

describe('filter.matches', () => {
  it('skips ignored senders (case-insensitive)', () => {
    const r = matches(persona(), chat({ username: 'streamelements', message: 'lurking' }));
    expect(r).toMatchObject({ match: false, reason: 'ignored_sender' });
  });

  it('skips ignored prefixes', () => {
    const r = matches(persona(), chat({ message: '!drop link' }));
    expect(r).toMatchObject({ match: false, reason: 'ignored_prefix', detail: '!' });
  });

  it('matches a mention substring case-insensitively', () => {
    const r = matches(persona(), chat({ message: 'hey @Tovar what about trigun' }));
    expect(r).toMatchObject({ match: true, reason: 'mention', detail: '@tovar' });
  });

  it('matches a bare-name mention', () => {
    const r = matches(persona(), chat({ message: 'tovar is the best' }));
    expect(r).toMatchObject({ match: true, reason: 'mention', detail: 'tovar' });
  });

  it('does not match when nothing applies', () => {
    const r = matches(persona(), chat({ message: 'random chat noise' }));
    expect(r).toMatchObject({ match: false, reason: 'no_match' });
  });

  it('respondToQuestions=true catches messages ending in ?', () => {
    const r = matches(
      persona({ respondToQuestions: true, respondToMentions: [] }),
      chat({ message: 'what time is the stream?' }),
    );
    expect(r).toMatchObject({ match: true, reason: 'question' });
  });

  it('ignoredSender wins over a mention', () => {
    const r = matches(persona(), chat({ username: 'nightbot', message: 'tovar lurking' }));
    expect(r).toMatchObject({ match: false, reason: 'ignored_sender' });
  });

  it('ignoredPrefix wins over a mention', () => {
    const r = matches(persona(), chat({ message: '!so tovar' }));
    expect(r).toMatchObject({ match: false, reason: 'ignored_prefix' });
  });

  it('keyword triggers match when no mention', () => {
    const r = matches(
      persona({ respondToMentions: [], respondToKeywords: ['trigun'] }),
      chat({ message: 'trigun stampede was wild' }),
    );
    expect(r).toMatchObject({ match: true, reason: 'keyword', detail: 'trigun' });
  });
});
