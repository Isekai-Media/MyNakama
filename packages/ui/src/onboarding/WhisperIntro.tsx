import { useEffect, useMemo } from 'react';
import brandSvg from '../../../../brand/NakamaLogo-small.svg?raw';
import logoMaster from '../../../../brand/NakamaLogo.png';
import { WHISPER_MOTION_MS, introPlan, splitWhispers, whisperKeyframesCss } from './whisperMotion.ts';
import { prefersReducedMotion } from './motion.ts';

const LOGO_SIZE_PX = 280;

/**
 * Step 1, the whisper logo: the brand vector's two whispers drift in, the small one leans into
 * the big one, one soft bloom, settle; then the shaded PNG master holds. Skippable after the
 * first time (a click or a key); reduced motion shows the master still.
 */
export function WhisperIntro({ seenBefore, onDone }: { seenBefore: boolean; onDone: () => void }) {
  const plan = useMemo(() => introPlan({ reducedMotion: prefersReducedMotion(), seenBefore }), [seenBefore]);
  const layers = useMemo(() => splitWhispers(brandSvg), []);

  useEffect(() => {
    const timer = window.setTimeout(onDone, plan.durationMs);
    if (!plan.skippable) return () => window.clearTimeout(timer);
    const skip = () => onDone();
    window.addEventListener('keydown', skip);
    window.addEventListener('pointerdown', skip);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', skip);
      window.removeEventListener('pointerdown', skip);
    };
  }, [plan, onDone]);

  const entrance = { animationDuration: `${WHISPER_MOTION_MS.entrance}ms` };
  const master = plan.animate
    ? { animation: `nakama-fade-in ${WHISPER_MOTION_MS.crossfade}ms ease-out ${WHISPER_MOTION_MS.entrance}ms both` }
    : undefined;
  return (
    <div className="nakama-onboarding__centre" role="img" aria-label="Nakama">
      <style>{whisperKeyframesCss()}</style>
      <div className="nakama-whisper" style={{ width: LOGO_SIZE_PX, height: LOGO_SIZE_PX }}>
        {plan.animate && <div className="nakama-whisper__glow" style={entrance} />}
        {plan.animate && (
          <svg className="nakama-whisper__vector" viewBox={layers.viewBox} width={LOGO_SIZE_PX} height={LOGO_SIZE_PX} aria-hidden="true">
            <g dangerouslySetInnerHTML={{ __html: layers.defs }} />
            <g className="nakama-whisper__big" style={entrance} dangerouslySetInnerHTML={{ __html: layers.big.join('') }} />
            <g className="nakama-whisper__small" style={entrance} dangerouslySetInnerHTML={{ __html: layers.small.join('') }} />
          </svg>
        )}
        <img className="nakama-whisper__master" src={logoMaster} alt="" width={LOGO_SIZE_PX} height={LOGO_SIZE_PX} style={master} draggable={false} />
      </div>
      {plan.skippable && <p className="mt-8 text-xs text-ink-muted">Press any key to skip</p>}
    </div>
  );
}
