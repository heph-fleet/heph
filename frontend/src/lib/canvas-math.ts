/**
 * Position inside a repeating cycle, always in [0, 1). The JavaScript remainder keeps the
 * sign of the input, which would turn negative coordinates into a negative canvas radius.
 */
export function unitPhase(value: number): number {
  const phase = ((value % 1) + 1) % 1;
  // Rounding can turn a tiny negative input into exactly 1.
  return phase < 1 ? phase : 0;
}
