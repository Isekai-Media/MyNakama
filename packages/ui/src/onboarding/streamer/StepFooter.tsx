export interface StepProps {
  /** true = the step was done (Continue); false = skipped, left for later. */
  onNext: (finished: boolean) => void | Promise<void>;
  last: boolean;
}

/** "Skip for now" and Continue (Finish on the last step), in the first run's buttons. */
export function StepFooter({ onNext, last, done = true }: StepProps & { done?: boolean }) {
  return (
    <div className="mt-2 flex items-center gap-4">
      <button type="button" onClick={() => void onNext(false)} className="px-5 py-3 rounded-full text-sm text-ink-muted hover:text-ink">
        Skip for now
      </button>
      <button type="button" onClick={() => void onNext(done)} className="px-10 py-3 rounded-full bg-accent text-white font-medium">
        {last ? 'Finish' : 'Continue →'}
      </button>
    </div>
  );
}
