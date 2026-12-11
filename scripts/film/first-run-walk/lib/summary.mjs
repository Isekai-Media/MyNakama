// What a walk reports: the screens it reached against the final order, its named checks, its pictures and any page
// error, as one JSON line per walk; the run's exit code is 0 only when every walk passed every check.

const BEFORE_SETUP = ['intro', 'name', 'streamer'];
const STREAMER_SETUP = ['setup-stage', 'setup-obs', 'setup-chat'];
const AFTER_SETUP = ['brain', 'voice', 'companion', 'persona', 'meet', 'app'];

/** The screens a walk must reach, in the first run's final order, then the app. */
export function expectedScreens(who) {
  return [...BEFORE_SETUP, ...(who === 'streamer' ? STREAMER_SETUP : []), ...AFTER_SETUP];
}

/** The new-persona steps the first run shows (the wizard's StepProgress labels): Voice is out (the scratch voice
 *  library is empty, as on a new PC), and Agent is out when the brain step already chose a brain (asked once). */
export function expectedPersonaSteps({ brainChosen }) {
  return ['General', ...(brainChosen ? [] : ['Agent']), 'Preferred companion', 'Memory', 'Confirm'];
}

/** Which brain the walk picks on the brain step: the desktop walk the first one found, so the asked-once path runs;
 *  the streamer walk none, so the Agent step's path runs. null = "Continue without a brain". */
export function brainToPick(who, found) {
  return who === 'desktop' ? found[0] ?? null : null;
}

/** null when the reached screens are exactly the expected ones in order; otherwise the first difference. */
export function screensInOrder(who, reached) {
  const want = expectedScreens(who);
  for (let i = 0; i < want.length; i += 1) {
    if (reached[i] !== want[i]) {
      const after = i === 0 ? 'at the start' : `after ${want[i - 1]}`;
      return `expected ${want[i]} ${after}, saw ${reached[i] ?? 'nothing'}`;
    }
  }
  return reached.length > want.length ? `an extra screen after app: ${reached[want.length]}` : null;
}

/** One walk's line. `checks` are `{ name, ok, why? }`; the screen order and the page errors are checks of their own. */
export function summarize({ who, screens, checks, pictures, pageErrors }) {
  const order = screensInOrder(who, screens);
  const all = [
    { name: 'screens in order', ok: order === null, why: order },
    ...checks,
    { name: 'no page error', ok: pageErrors.length === 0, why: `${pageErrors.length} logged` },
  ];
  const failed = all.filter((c) => !c.ok).map((c) => `${c.name}: ${c.why ?? 'failed'}`);
  return {
    who,
    ok: failed.length === 0,
    screens: [...screens],
    passed: all.filter((c) => c.ok).map((c) => c.name),
    failed,
    pictures: [...pictures],
    pageErrors: [...pageErrors],
  };
}

export function exitCode(lines) {
  return lines.length > 0 && lines.every((l) => l.ok) ? 0 : 1;
}
