import type { ReactNode } from 'react';
import { Btn } from '@nakama/kit';
import { StepCount } from '../StepCount.tsx';
import { VoiceInstallPanel } from '../../voice/install/VoiceInstallPanel.tsx';

/** One first-run screen, built from the kit: the question, one plain line, the answer, its buttons, "n of 7", and the
 *  voice install's one-line progress while it runs behind the flow (on every step after the voice question). */
export function StepShell({ step, title, line, children, actions, error, voiceStrip = false }: {
  step: string;
  title: string;
  line?: string;
  children?: ReactNode;
  actions: ReactNode;
  error?: string | null;
  voiceStrip?: boolean;
}) {
  return (
    <div className="nakama-onboarding__centre" data-first-run-step={step}>
      <div className="w-full max-w-3xl flex flex-col items-center gap-6 text-center">
        <StepTitle title={title} line={line} />
        {children && <div className="w-full flex flex-col items-center gap-4">{children}</div>}
        <div className="flex items-center gap-3">{actions}</div>
        {error && <p role="alert" className="text-body text-action">{error}</p>}
      </div>
      <StepCount step={step} />
      {voiceStrip && <div className="mt-6 w-full flex justify-center"><VoiceInstallPanel compact /></div>}
    </div>
  );
}

/** A big choice on a first-run screen (streamer yes or no, the brain, the companion): the kit's button, filled when
 *  picked. */
export function ChoiceTile({ picked, onPick, children, disabled, ...data }: {
  picked: boolean;
  onPick: () => void;
  children: ReactNode;
  disabled?: boolean;
} & Record<`data-${string}`, string>) {
  return (
    <Btn variant={picked ? 'primary' : 'secondary'} size="md" role="radio" aria-checked={picked} disabled={disabled}
      onClick={onPick} className="w-full flex-col gap-2 px-6 py-6" {...data}>
      {children}
    </Btn>
  );
}

/** The step's question and its line, in the type roles (the app's page header is the frame's alone). */
export function StepTitle({ title, line }: { title: string; line?: string }) {
  return (
    <div className="flex flex-col items-center gap-2 text-center">
      <p role="heading" aria-level={1} className="text-page-title text-ink">{title}</p>
      {line && <p className="text-body text-ink-muted max-w-xl">{line}</p>}
    </div>
  );
}
