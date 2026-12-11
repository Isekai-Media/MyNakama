import { useState } from 'react';
import { Btn, companionArt, PRESENCE_POSE } from '@nakama/kit';
import { avatarAssetUrl } from '../../api/avatar.ts';
import type { SpeciesInfo } from '../../api/species.ts';
import { STUDIO_COPY } from '../../lib/companionStudio.ts';

/** The mark on the option that is the companion in use. */
const IN_USE = ' (in use)';

/** An option's words: the companion's name, and "(in use)" on the one in use. Every companion is drawn by the one
 *  body engine (port S10, Part A), so no option carries an engine mark. */
function optionLabel(s: SpeciesInfo, chosen: string | null): string {
  return s.id === chosen ? `${s.name}${IN_USE}` : s.name;
}

/** The picture in the box beside the dropdown: the companion's awake still, the one the Overview shows when it is awake
 *  (`PRESENCE_POSE.awake`), else the thumb its package ships, else none (the box then shows its initial). */
export function previewPicture(s: SpeciesInfo | null): string | null {
  if (!s) return null;
  const awake = companionArt(s.id)?.art[PRESENCE_POSE.awake];
  if (awake) return awake;
  return s.thumbRel ? avatarAssetUrl(s.thumbRel) : null;
}

/** The companion the dropdown shows: the one previewed while the companion in use is still the one it was previewed
 *  from, else the one in use (a Load, a way back or Settings moved it). Never one that is not installed. */
export function shownPreview(held: { from: string | null; id: string | null }, chosen: string | null, species: readonly SpeciesInfo[]): string | null {
  const id = held.from === chosen ? held.id : chosen;
  return species.some((s) => s.id === id) ? id : chosen;
}

/**
 * The installed companions as one dropdown at the top of the studio's control panel, with a
 * Load button under them. The dropdown only PREVIEWS: the box beside it shows that companion's awake
 * still and its line, and nothing is saved or loaded. Load chooses the previewed companion (`onChoose`, the species
 * store, as Settings › Companion does), and every renderer takes it. The loading overlay shows this same picker when a
 * load fails (CompanionStudio.tsx).
 */
export function CompanionPicker({ species, chosen, onChoose }: { species: readonly SpeciesInfo[]; chosen: string | null; onChoose: (id: string) => void }) {
  const [held, setHeld] = useState<{ from: string | null; id: string | null }>({ from: chosen, id: chosen });
  const preview = shownPreview(held, chosen, species);
  return (
    <CompanionPickerView
      species={species}
      chosen={chosen}
      preview={preview}
      onPreview={(id) => setHeld({ from: chosen, id })}
      onLoad={() => { if (preview && preview !== chosen) onChoose(preview); }}
    />
  );
}

/** The picker as drawn: the previewed companion's picture and line, the dropdown holding it, and Load (off while the
 *  previewed companion is the one in use). */
export function CompanionPickerView({ species, chosen, preview, onPreview, onLoad }: {
  species: readonly SpeciesInfo[];
  chosen: string | null;
  preview: string | null;
  onPreview: (id: string) => void;
  onLoad: () => void;
}) {
  if (species.length === 0) return <p className="text-xs text-ink-muted">{STUDIO_COPY.noCompanions}</p>;
  const shown = species.find((s) => s.id === preview) ?? null;
  const picture = previewPicture(shown);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2.5">
        {picture ? (
          <img src={picture} alt="" className="w-10 h-10 rounded-lg object-cover shrink-0" draggable={false} />
        ) : (
          <span aria-hidden="true" className="w-10 h-10 rounded-lg shrink-0 bg-surface-raised border border-line flex items-center justify-center text-sm font-semibold text-accent">
            {shown ? shown.name.charAt(0).toUpperCase() : ''}
          </span>
        )}
        <select
          aria-label={STUDIO_COPY.pickerTitle}
          value={preview ?? ''}
          onChange={(e) => onPreview(e.target.value)}
          className="flex-1 min-w-0 px-3 py-1.5 rounded-md bg-canvas border border-line text-sm font-semibold"
        >
          {species.map((s) => (
            <option key={s.id} value={s.id}>{optionLabel(s, chosen)}</option>
          ))}
        </select>
      </div>
      {shown?.description && <p className="text-xs text-ink-muted leading-snug">{shown.description}</p>}
      <Btn variant="primary" className="self-start" disabled={!preview || preview === chosen} onClick={onLoad}>{STUDIO_COPY.load}</Btn>
    </div>
  );
}
