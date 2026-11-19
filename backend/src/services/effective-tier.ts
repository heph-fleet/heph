/**
 * Effective tier shown by the API, aligned with the `HephHook.effectiveTierOf` rule (SEC-FIX-06).
 *
 * `MachineRegistry.tierOf` grants Silver solely because age >= 30 days. The hook downgrades Silver
 * to Bronze when a machine WITHOUT valid hardware attestation has been inactive for more than 7 days, or has not
 * ever been active. Gold is unaffected (it requires valid attestation).
 *
 * Indexer note: `last_active_at` is set at registration (block timestamp), whereas on-chain
 * the value is 0 until the first swap. Therefore "has been active" is read as
 * `lastActiveAt > registeredAt`.
 */
export const SILVER_MIN_AGE_SEC = 30 * 86_400;
export const SILVER_ACTIVITY_WINDOW_SEC = 7 * 86_400;

export interface EffectiveTierInput {
  tier?: number | string | bigint | null;
  attestationValid?: boolean | null;
  registeredAt?: number | string | bigint | null;
  lastActiveAt?: number | string | bigint | null;
}

export function computeEffectiveTier(
  machine: EffectiveTierInput,
  nowSec: number = Math.floor(Date.now() / 1000),
): number {
  const currentTier = Number(machine.tier ?? 0);
  if (currentTier >= 2) return 2; // Gold stays 2

  // Valid hardware attestation unlocks Silver with no activity requirement.
  if (Boolean(machine.attestationValid)) return 1;

  const regAt = Number(machine.registeredAt ?? 0);
  if (regAt <= 0 || nowSec - regAt < SILVER_MIN_AGE_SEC) return 0;

  const lastActive = Number(machine.lastActiveAt ?? 0);
  const everActive = lastActive > regAt;
  if (everActive && nowSec - lastActive <= SILVER_ACTIVITY_WINDOW_SEC) return 1;

  return 0;
}
