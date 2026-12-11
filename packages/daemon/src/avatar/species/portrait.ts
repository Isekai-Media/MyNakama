/**
 * The body's portrait (the one-brain path, the picture as option a): a short description of what the companion
 * looks like, which goes in the self brief as the `look:` line (`avatar/body.ts`), so every brain can say what it
 * looks like without being handed an image. The same read holds what the companion IS (`kind()`, its manifest's
 * `kind`), which the self brief's first sentence words; a manifest that names none gives '', and the body calls it a
 * companion.
 *
 * THE SOURCE IS FIXED: the manifest of the companion in use (`companionLook`: name, kind, size, what it stays in, its
 * moves), read by the companions list's own checked readers. No setting, socket message, chat line or memory text
 * names it or replaces it. Which companion is in use is resolved exactly as the species list's route resolves it
 * (`resolveChosen`), so the brief never describes a body the stage is not showing.
 *
 * ONE READ, ONE PUBLICATION: the
 * companion sheet (`sheetOf`, `brain/companionSheet.ts`) is derived from the same resolved manifest in the same
 * refresh, and the look, the kind and the sheet are written together under one generation. A swap therefore changes
 * the brief once, and no turn can name one companion while its sheet still describes another.
 *
 * Since port S10, Part A, no prop folder is read here: the old package's `portrait.txt` and `creature.kind` are out
 * of the brief, and a settings file that still names the old package gets the default companion's description.
 */
import { companionLook, resolveChosen, type InstalledCompanion } from './companions.js';

export interface BodyPortraitDeps {
  /** The chosen species id from the companion settings; null (or an id no longer installed) is the default one. */
  chosen: () => string | null;
  /** The companions installed (`listCompanions`). */
  companions: () => Promise<readonly InstalledCompanion[]>;
  /** The lines the brief carries about the companion in use (its sheet), from the same manifest; none when absent. */
  sheetOf?: (companion: InstalledCompanion) => readonly string[];
}

/** What one refresh read: the look, the kind and the sheet of ONE companion, published as one value. */
interface Portrait { readonly text: string; readonly what: string; readonly sheet: readonly string[] }
const NONE: Portrait = { text: '', what: '', sheet: [] };

export class BodyPortrait {
  private now: Portrait = NONE;
  private calls = 0;

  constructor(private readonly deps: BodyPortraitDeps) {}

  /** The description, worded from the manifest; '' when no companion is installed. */
  get(): string { return this.now.text; }

  /** What the companion in use is, in its manifest's own word; '' when it names none or none is installed. */
  kind(): string { return this.now.what; }

  /** The sheet of the same companion as `get()` and `kind()`; none without `sheetOf` or without a companion. */
  sheet(): readonly string[] { return this.now.sheet; }

  /** Read the companions again (at boot, and when the chosen species changes). Never throws: no companion, no line. */
  async refresh(): Promise<void> {
    // Two reads can finish out of order (two species changes within one disk read): only the latest call writes,
    // and it writes the look, the kind and the sheet at once.
    const call = ++this.calls;
    let next: Portrait = NONE;
    try {
      const companions = await this.deps.companions();
      const inUse = resolveChosen(this.deps.chosen(), companions.map((c) => c.info));
      const companion = inUse && companions.find((c) => c.info === inUse);
      if (companion) next = { text: companionLook(companion), what: companion.info.kind ?? '', sheet: this.deps.sheetOf?.(companion) ?? [] };
    } catch { /* a companions folder (or a sheet) that cannot be read is no companion */ }
    if (call === this.calls) this.now = next;
  }
}
