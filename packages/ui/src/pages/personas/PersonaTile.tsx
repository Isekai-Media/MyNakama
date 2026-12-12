import { useNavigate } from 'react-router-dom';
import { Btn, PersonaCard, StatusPill } from '@nakama/kit';
import { OPEN_CHAT_LABEL } from '../../components/OpenChatButton.tsx';
import type { BrainLoad } from '../../api/brainLoad.ts';
import { personaCardView, personaMic } from '../../adapters/personas.ts';
import { pressTurnsOn } from '../../adapters/power.ts';
import type { BrainPersonaConfig } from '../../lib/personaAgent.ts';
import { useRuntime } from '../../store/runtime.ts';
import type { SettingsBrainRead } from '../../store/settingsBrain.ts';
import { useWarmup } from '../../store/warmup.ts';
import { useBrainQuestion } from '../../store/brainQuestions.ts';
import { startTalk, stopTalk, useTalk, useTalkOwner } from '../../voice/talkState.ts';
import { useMicInstallBlock } from '../../voice/micRule.tsx';

/**
 * One persona on the Personas screen: the kit's PersonaCard, fed by adapters/personas.ts from the runtime, warm-up
 * and talk stores and the load read the screen holds. Its power turns it on or off (the screen holds a press while
 * another is on its way); its mic is the one talk mic (slice B); Edit and Open chat go to the persona's pages. The
 * default persona (the one the Overview's Start starts) carries the Default badge; every other one offers Make default.
 */
export function PersonaTile({ persona, settingsBrain, load, companion, turningOn, held, onPower, onDelete, isDefault = false, onMakeDefault, defaultHeld = false, streamingNow }: {
  persona: BrainPersonaConfig;
  settingsBrain: SettingsBrainRead;
  load: BrainLoad | null | undefined;
  companion: string;
  turningOn: boolean;
  held: boolean;
  onPower: (id: string, on: boolean) => void;
  onDelete: (id: string) => void;
  /** This is the default persona: it carries the Default badge. */
  isDefault?: boolean;
  /** Absent: the default is not known yet, so no persona offers Make default. */
  onMakeDefault?: (id: string) => void;
  /** Another Make default is on its way: this one takes no press until it settles. */
  defaultHeld?: boolean;
  /** Stream mode, from the Personas page. False keeps an unbriefed Chat seat off this card's warning line. */
  streamingNow?: boolean;
}) {
  const navigate = useNavigate();
  const runtime = useRuntime((s) => s.byId[persona.id]);
  const warmup = useWarmup((s) => s.byId[persona.id]);
  /** Its Brain asks a question at start: Open chat is highlighted, in the question's words (the user answers there). */
  const asking = useBrainQuestion(persona.id);
  const talk = useTalk();
  const owner = useTalkOwner((s) => s.present);
  const view = personaCardView({ persona, settingsBrain, runtime, warmup, load, turningOn, streamingNow });
  const install = useMicInstallBlock();
  const asIs = personaMic(persona.id, talk, owner);
  /** The one mic rule (G2): without the voice engine a mic that is off cannot be turned on, and its hint says why
   *  (the page shows Install voice engine once, above the cards). A mic that is on can still be turned off. */
  const mic = install && !asIs.micOn ? { ...asIs, micDisabled: true, micHint: install.reason } : asIs;
  const at = `/personas/${encodeURIComponent(persona.id)}`;
  return (
    <PersonaCard
      {...view}
      {...mic}
      companion={companion}
      powerDisabled={held}
      onPower={(state) => onPower(persona.id, pressTurnsOn(state))}
      onMic={(on) => { if (on) void startTalk(); else stopTalk(); }}
      onEdit={() => navigate(at)}
      onOpenCli={() => navigate(`${at}/cli`)}
      openCliLabel={OPEN_CHAT_LABEL}
      marker={<DefaultMark name={persona.displayName || persona.name} isDefault={isDefault} held={defaultHeld} onMake={onMakeDefault ? () => onMakeDefault(persona.id) : undefined} />}
      {...(asking ? { openCliAttention: asking.question.words } : {})}
      onDelete={onDelete}
    />
  );
}

export const DEFAULT_BADGE = 'Default';
export const MAKE_DEFAULT = 'Make default';
const DEFAULT_BADGE_HINT = "The Overview's Start starts this persona.";

/** The default persona's badge, or Make default on every other one (none while the default is still being read). */
export function DefaultMark({ name, isDefault, held, onMake }: { name: string; isDefault: boolean; held: boolean; onMake: (() => void) | undefined }) {
  if (isDefault) {
    return (
      <span data-default-badge="" title={DEFAULT_BADGE_HINT}><StatusPill tone="active" label={DEFAULT_BADGE} dot={false} /></span>
    );
  }
  if (!onMake) return null;
  return (
    <Btn variant="quiet" data-make-default="" aria-label={`${MAKE_DEFAULT}: ${name}`} disabled={held} onClick={held ? undefined : onMake}>{MAKE_DEFAULT}</Btn>
  );
}
