/**
 * The start-up logo's words and its hand-over. index.html draws the logo (`#nakama-boot`) before any script; these
 * only change it: words when the start is slow or failed (the logo stops moving), and a fade into the app.
 */
const BOOT = 'nakama-boot', SAY = 'nakama-boot__say', WHY = 'nakama-boot__why';

/** The fade into the app (index.html's `#nakama-boot` transition is the same length). */
export const HANDOVER_MS = 240;

/** Plain words (rule 7: draft wording until the final public text is set). */
export const BOOT_WORDS = {
  stall: 'Nakama is taking longer than usual to start. It is still trying.',
  failed: 'Nakama could not start. Close it and open it again.',
} as const;

interface BootElement { textContent: string | null; classList: { add(c: string): void; contains(c: string): boolean }; remove(): void }
export interface BootDocument { getElementById(id: string): BootElement | null }

export function bootSay(doc: BootDocument, kind: keyof typeof BOOT_WORDS, reason?: string): void {
  const boot = doc.getElementById(BOOT);
  if (!boot) return;
  boot.classList.add('is-still');
  const say = doc.getElementById(SAY), why = doc.getElementById(WHY);
  if (say) say.textContent = BOOT_WORDS[kind];
  if (why) why.textContent = reason ?? '';
}

interface Timing { frame(f: () => void): void; later(f: () => void, ms: number): void }
const browserTiming: Timing = { frame: (f) => requestAnimationFrame(() => f()), later: (f, ms) => setTimeout(f, ms) };

/** After two frames (the app has painted under the logo), fade the logo out, then take it away. */
export function handOver(doc: BootDocument, t: Timing = browserTiming): void {
  const boot = doc.getElementById(BOOT);
  if (!boot || boot.classList.contains('is-leaving')) return;
  t.frame(() => t.frame(() => {
    if (boot.classList.contains('is-leaving')) return;
    boot.classList.add('is-leaving');
    t.later(() => boot.remove(), HANDOVER_MS);
  }));
}
