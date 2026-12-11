import { recordApprovedCounterparty } from "../../backend/src/services/sentinel-detector";

export const DEFAULT_TEXEL_MERCHANT = "0x8E358e4b9135B99e501bA38391076293E7f2457D";
export const REF_001_MACHINE_ID =
  "0x3d3e122788f9ef4df923b71b39fea1b162bccc9a97386520290883feeaf4bc4e";

export function configureTexelSentinelAllowlist(
  machineId: string = REF_001_MACHINE_ID,
  texelAddress: string = DEFAULT_TEXEL_MERCHANT,
): void {
  console.log(`[Sentinel Allowlist] Registering approved counterparty for ${machineId}`);
  console.log(`    Approved Counterparty: ${texelAddress}`);
  recordApprovedCounterparty(machineId, texelAddress);
  console.log(
    `[Sentinel Allowlist] Successfully registered. Recurring payments will not trigger NEW_COUNTERPARTY.`,
  );
}

if (import.meta.main) {
  configureTexelSentinelAllowlist();
}
