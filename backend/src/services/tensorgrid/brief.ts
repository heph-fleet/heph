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
    case "create-key":
      return [`API key created and stored for machine ${short(data.machineId)}`];
    case "deposit":
      return [`Deposit claimed for machine ${short(data.machineId)}`];
    case "draw-quote":
      return [`Quote request_hash: ${short(data?.request_hash)}`];
    case "draw": {
      const receipt = data?.receipt ?? {};
      return [
        `Job id: ${short(data?.job_id)}`,
        `Draw outcome: ${short(data?.result?.draw?.outcome)}`,
        `Charged: ${usdg(data?.amount)}`,
        `Receipt leaf: ${short(receipt.leaf)}`,
        `Anchor tx: ${short(receipt.tx_hash)}`,
      ];
    }
    case "receipt":
      return [
        `Receipt valid: ${yesNo(data.valid)}`,
        data.valid === false
          ? `Reason: ${short(data.reason)}`
          : `Anchor tx: ${short(data.anchorTx)}`,
      ];
    case "status":
      return [
        `Machine frozen: ${yesNo(data.frozen)}`,
        `Frozen seen at: ${short(data.frozenDetectedAt)}`,
        `First refused call: ${short(data.firstRefusedAt)}`,
        `TensorGrid says keys_paused: ${short(data.account?.keys_paused)}`,
        `TensorGrid says stopped: ${short(data.account?.stopped)}`,
      ];
    case "pause":
      return [`Every key paused for machine ${short(data.machineId)}`];
    case "resume":
      return [`Key resumed for machine ${short(data.machineId)}`];
    case "withdraw":
      return [`Withdrawal requested for machine ${short(data.machineId)}`];
    default:
      return [];
  }
}
