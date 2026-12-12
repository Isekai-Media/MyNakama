import { homedir } from 'node:os';
import { SILENCE_MS } from './silence.js';
import { join } from 'node:path';
import { AGENT_UPDATES_DEFAULT } from '@nakama/contracts/plugin';
import type { NakamaSettings } from './types.js';
import { DEFAULT_CHAT_OVERLAY } from './chatOverlay.js';
import { DEFAULT_CHAT_WINDOW } from './chatWindow.js';

/**
 * The three facts, `userName` and `defaultPersona` are deliberately NOT here: load.ts spreads these defaults
 * under the file, so a default fact would overwrite the migration from `profile` and turn an existing streamer install into a
 * non-streamer. Their defaults are the contract's (`DEFAULT_STREAM_FACTS`, none, none), applied by `facts.ts`.
 */
export function defaultSettings(): NakamaSettings {
  return {
    chatOverlay: { ...DEFAULT_CHAT_OVERLAY },
    chatWindow: { ...DEFAULT_CHAT_WINDOW },
    dataDir: join(homedir(), '.nakama'),
    host: '127.0.0.1',
    port: 3737,
    streamerBot: {
      sendAsBot: true, // replies post to the platform they came from; an existing file keeps its own value
      url: 'ws://127.0.0.1:8080/',
      reconnectIntervalMs: 5_000,
      botUsernames: [],
    },
    defaultCooldowns: {
      perPersonaSeconds: 45,
      perChatterSeconds: 120,
      globalCapPerHour: 30,
    },
    conversation: {
      silenceMs: SILENCE_MS.default, // 1500 since 2026-11-22 (settings/silence.ts); was 3000
      fillerAcks: false, // no "Hmm, let me think" unless the streamer turns it on
      wake: {}, // `on` unset: the profile decides, off on every profile (resolveWakeOn); a saved choice is kept
      agentUpdates: AGENT_UPDATES_DEFAULT, // three short beats; "end only" is the other choice
    },
    security: {
      chatCliSafeMode: true, // safe by default — chat CLIs get no tools
    },
    memory: { save: true }, // what is said is saved unless the streamer turns it off
    anonymizeViewers: false,
    theme: 'auto',
  };
}
