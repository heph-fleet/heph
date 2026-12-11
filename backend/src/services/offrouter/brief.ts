/**
 * A short, readable account of what a team command did, for the screen during a recording.
 * It shows only what the backend already returns: never a key, token, or local path.
 */
const yesNo = (value: unknown) =>
  value === true ? "yes" : value === false ? "no" : "not recorded";
const usdg = (units: unknown) => `${Number(units) / 1e6} USDG`;
const short = (value: unknown) => String(value ?? "-");

export function formatBrief(command: string, status: number, body: any): string[] {
  const error = body?.error;
  if (status >= 400 || error) {
    return [`Refused: ${short(error?.code ?? status)}`, ...(error?.message ? [error.message] : [])];
  }
  const data = body?.data ?? {};
  switch (command) {
    case "claim":
      return [
        `Key claimed and stored for machine ${short(data.machineId)}`,
        `Credited: ${usdg(data.creditedUnits)}`,
      ];
    case "topup":
      return [`Top-up accepted for machine ${short(data.machineId)}`];
    case "ask": {
      const receipt = data.receipt ?? {};
      return [
        `Answer: ${short(data.answer)}`,
        ...(data.encrypted === false ? ["Text question, not end-to-end encrypted"] : []),
        `Receipt: ${short(receipt.receiptId)}`,
        receipt.valid === false
          ? `Receipt did not verify: ${short(receipt.reason)}`
          : `Signature valid: ${yesNo(receipt.valid)}`,
        // For a text question the signed hashes have never matched the bytes we hold; one
        // neutral line says so without suggesting that the signature failed.
        ...(data.encrypted === false && !(data.requestMatches && data.responseMatches)
          ? ["Match with this question and answer: not established"]
          : [
              `Matches the question: ${yesNo(data.requestMatches)}`,
              `Matches the answer: ${yesNo(data.responseMatches)}`,
            ]),
        ...(data.chargeUsd ? [`Charge: $${data.chargeUsd}`] : []),
      ];
    }
    case "status": {
      const vendor = data.vendor ?? {};
      // Only the fields a viewer can read in one glance: who owns the key, and whether it is
      // active. `totals`, `usage_daily`, and `recent_usage` are nested objects not meant for
      // a one-line screen and are left out on purpose.
      const vendorLines =
        vendor && typeof vendor === "object" && !vendor.error
          ? [
              `OffRouter says owner: ${short(vendor.owner)}`,
              `OffRouter says status: ${short(vendor.status)}`,
              `OffRouter says balance_usdc: ${short(vendor.balance_usdc)}`,
              `OffRouter says deposited_usdc: ${short(vendor.deposited_usdc)}`,
              `OffRouter says spent_usdc: ${short(vendor.spent_usdc)}`,
            ]
          : [`OffRouter key lookup: ${short(vendor?.error ?? "not available")}`];
      return [
        `Machine frozen: ${yesNo(data.frozen)}`,
        `Frozen seen at: ${short(data.frozenDetectedAt)}`,
        `Key paused at: ${short(data.pausedAt)}`,
        `First refused call: ${short(data.firstRefusedAt)}`,
        `Credited (our record): ${usdg(data.creditedUnits)}`,
        ...vendorLines,
      ];
    }
    case "resume":
      return [`Key resumed for machine ${short(data.machineId)}`];
    case "close":
      return [`Key closed for machine ${short(data.machineId)}`];
    default:
      return [];
  }
}
