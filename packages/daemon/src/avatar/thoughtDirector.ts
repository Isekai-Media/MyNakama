import { logger } from '../core/logger.js';
import { activePersona } from '../personas/activePersona.js';
import type { EventBus } from '../core/eventBus.js';
import type { AvatarHub } from './hub.js';
import type { PersonaManager } from '../personas/manager.js';

const log = logger.child({ component: 'avatar-thoughts' });

/**
 * Hard-template idle thoughts — one sentence each, zero tokens, always available
 * (#104-safe: no CLI/API). They are the FALLBACK + the v1 content. The AI-batch
 * refill (s-idle-thoughts-ai) calls `enqueue()` to drop persona-unique sentences
 * AHEAD of these in the queue, generated a batch at a time so token cost amortizes.
 */
const TEMPLATE_THOUGHTS: readonly string[] = [
  // Invite chat to talk to her with the "bot" keyword (add "bot" to the persona's keyword triggers,
  // PersonaEditor → Filters → Keyword triggers, so these musings actually pay off). She's always
  // listening, so viewers don't HAVE to @ her — a stray "bot" is enough.
  "Psst — you don't have to be shy. Just say \"bot\" and I'll chat with you!",
  'Fun fact: drop the word "bot" in chat and I\'ll actually talk back. Try me!',
  "Is that a bot? Yep — and I'm listening! Say \"bot\" anytime and let's talk.",
  "I'm always tuned in… toss a \"bot\" in chat and we can hang out.",
  'You can just say "bot" if you want to ask me something — I love a good conversation.',
  // Emotion-flavored musings so the spoken/bubbled thoughts match her drifting expression.
  'Honestly? Today feels like a great day to be hanging out with all of you.', // happy
  "Mmm, this is nice — just vibing here with chat.", // relaxed
  "Ooh, did something just happen? I'm always curious what you're all up to.", // surprised / curious
  "I keep thinking about that last clutch play — what a moment!", // happy
  "It's so cozy hanging out here with everyone.", // relaxed
  'Wait… is someone lurking quietly out there? I see you. 👀', // surprised / playful
  // Cozy general life-beats.
  'I wonder what we should play next on stream.',
  'Sometimes I just like watching the world go by from here.',
  'I should probably stretch my legs and walk around a bit.',
  'I hope the next raid brings some fun new faces.',
  'Note to self: remember to thank the regulars later.',
];

interface ThoughtDirectorDeps {
  bus: EventBus;
  hub: AvatarHub;
  /** Optional — when present, the active persona's `avatar.thoughtSeeds` are used
   *  instead of the generic pool (so different bots think differently). */
  manager?: PersonaManager;
  /** Quiet while I game (brain/agents/gameHush.ts): while true, no idle thought is shown or spoken. */
  hushed?: () => boolean;
}

/**
 * Idle "random thoughts" director (s-idle-thoughts). While enabled AND idle (no
 * real reply being generated, no recent alert), it pops one one-sentence thought
 * from a QUEUE roughly once a minute and shows it in the head thought bubble
 * (`cmd:'think' on+text`), hiding it a few seconds later. The queue decouples
 * content from cadence: templates fill it for free; AI-batch generation can
 * `enqueue()` unique sentences without ever blocking the tick. Motions are NOT
 * here — the renderer's local AutoAI scheduler randomizes those at zero token cost.
 */
export class ThoughtDirector {
  private enabled = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private hideTimer: ReturnType<typeof setTimeout> | null = null;
  private queue: string[] = [];
  private replying = false; // a real reply is generating → don't talk over it
  private lastAlertAt = 0;
  private static readonly TICK_MS = 60_000; // one thought ~per minute
  private static readonly SHOW_MS = 7_000; // how long a thought stays up
  private static readonly REFILL_AT = 3; // top the queue up below this

  constructor(private deps: ThoughtDirectorDeps) {
    deps.bus.subscribe((e) => {
      if (e.type === 'reply.working') this.replying = true;
      else if (
        e.type === 'reply.draft' || e.type === 'reply.sent' ||
        e.type === 'reply.skipped' || e.type === 'reply.failed'
      ) this.replying = false;
      else if (e.type === 'alert') this.lastAlertAt = Date.now();
    });
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  setEnabled(on: boolean): void {
    if (this.enabled === on) return;
    this.enabled = on;
    if (on) {
      this.refill();
      this.timer = setInterval(() => this.tick(), ThoughtDirector.TICK_MS);
      log.info('idle thoughts ON');
    } else {
      if (this.timer) clearInterval(this.timer);
      this.timer = null;
      this.clearBubble();
      log.info('idle thoughts OFF');
    }
  }

  /** Drop externally-generated (AI-batch) thoughts to the FRONT of the queue so the
   *  unique ones play before the generic templates. Seam for s-idle-thoughts-ai. */
  enqueue(thoughts: string[]): void {
    const clean = thoughts.map((t) => this.sanitize(t)).filter((t): t is string => !!t);
    if (clean.length) this.queue.unshift(...clean);
  }

  /** One sentence, single-spaced, sane length (the bubble auto-fits, but keep it tidy). */
  private sanitize(t: string): string | null {
    const s = (t ?? '').replace(/\s+/g, ' ').trim();
    if (!s) return null;
    return s.length > 160 ? `${s.slice(0, 157).trimEnd()}…` : s;
  }

  /** Runtime identity follows the on persona. */
  private activePersona() {
    return activePersona(this.deps.manager?.list() ?? []);
  }

  /** The active avatar persona's custom thought seeds (sanitized), or [] if none. */
  private personaSeeds(): string[] {
    const seeds = this.activePersona()?.avatar?.thoughtSeeds ?? [];
    return seeds.map((t) => this.sanitize(t)).filter((t): t is string => !!t);
  }

  private refill(): void {
    if (this.queue.length >= ThoughtDirector.REFILL_AT) return;
    // Per-persona seeds take over when present (different bots → different thoughts);
    // otherwise the generic built-in pool. Shuffled so the order varies each cycle.
    const seeds = this.personaSeeds();
    const pool = seeds.length ? [...seeds] : [...TEMPLATE_THOUGHTS];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j]!, pool[i]!];
    }
    this.queue.push(...pool);
  }

  private tick(): void {
    if (!this.enabled) return;
    const tts = this.activePersona()?.avatar?.tts;
    const speakIt = !!(tts?.enabled && tts.thoughts);
    if (!this.deps.hub.watched && !(speakIt && this.deps.hub.countOf('listen') > 0)) return;
    if (this.replying || Date.now() - this.lastAlertAt < 8000) return; // yield to real reactions
    if (this.deps.hushed?.()) return; // a game is in front: keep the thought for later
    this.refill();
    const thought = this.queue.shift();
    if (!thought) return;
    if (speakIt) {
      // Speak it WITH a synced caption: the renderer reveals the bubble when the audio starts and
      // hides it when speech ends (s-tts-architecture) — so words + voice land together instead of
      // the bubble showing seconds early. No separate think + no fixed hide timer here.
      const voice = this.activePersona()?.avatar?.voice;
      this.deps.hub.send({
        v: 1, cmd: 'say', text: thought, caption: thought,
        provider: voice?.provider ?? 'web-speech',
        voice: voice?.voiceId ?? voice?.voiceName,
        rate: voice?.rate, pitch: voice?.pitch, fx: voice?.fx,
        face: false, // a passing musing — don't spin the body to the camera
      }, { personaId: this.activePersona()?.id, source: 'thought' });
      if (this.hideTimer) { clearTimeout(this.hideTimer); this.hideTimer = null; }
    } else {
      // Text-only thought (no TTS): show the bubble for the show window, then hide.
      this.deps.hub.send({ v: 1, cmd: 'think', on: true, text: thought });
      if (this.hideTimer) clearTimeout(this.hideTimer);
      this.hideTimer = setTimeout(() => {
        // Never hide a REAL thinking bubble that took over while ours was up.
        if (!this.replying) this.deps.hub.send({ v: 1, cmd: 'think', on: false });
      }, ThoughtDirector.SHOW_MS);
    }
    log.debug({ thought, queued: this.queue.length, spoken: speakIt }, 'idle thought');
  }

  private clearBubble(): void {
    if (this.hideTimer) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
    if (this.deps.hub.watched && !this.replying) {
      this.deps.hub.send({ v: 1, cmd: 'think', on: false });
    }
  }

  /** Stop timers (daemon shutdown). */
  stop(): void {
    this.setEnabled(false);
  }
}
