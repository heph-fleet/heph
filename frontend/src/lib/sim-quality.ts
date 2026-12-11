/**
 * Automatic quality for the 3D view on phones: when one stays slow, it draws somewhat fewer
 * pixels. Computers always keep full quality. It never steps back up, so the picture does not
 * keep changing.
 */

export interface QualityState {
  reduced: boolean;
  /** Slow seconds in a row. */
  slow: number;
}

export const SLOW_FPS = 26;
export const SLOW_SECONDS = 4;
/** Pixel ratio of a slow phone; sharp enough to keep text readable. */
export const REDUCED_RATIO = 1.15;
export const QUALITY_START: QualityState = { reduced: false, slow: 0 };

/** Takes the frame rate of the last second. */
export function judgeQuality(state: QualityState, fps: number): QualityState {
  if (state.reduced || fps >= SLOW_FPS) return { reduced: state.reduced, slow: 0 };
  const slow = state.slow + 1;
  return slow < SLOW_SECONDS ? { reduced: false, slow } : { reduced: true, slow: 0 };
}

export const reducedRatio = (ratio: number) => Math.min(ratio, REDUCED_RATIO);
