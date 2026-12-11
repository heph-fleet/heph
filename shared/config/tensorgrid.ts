/**
 * TensorGrid, a third-party GPU/AI/quantum vendor (proof of concept, not announced).
 * `pay_to` and the network were read from the public, unauthenticated `GET /api/v1/health` on
 * 10 Dec 2026 and cross-checked against `openapi.json`'s own description of the USDG address.
 * Pinned here so a changed answer from the service can never redirect a payment.
 */
export const TENSORGRID_CONFIG = {
  baseUrl: "https://api.tensorgrid.run",
  chainId: 4663,
  treasury: "0x787b6dDE608ce1AF50789b39825234E398715b51",
  /**
   * The relayer that anchors a receipt's leaf on Robinhood Chain: a 0-value transaction to
   * itself whose input is `0x54475231` ("TGR1") followed by the 32-byte leaf. Not a contract
   * event, so this is only an informational cross-check, never a trust requirement.
   */
  anchorRelayer: "0x893D3cC53d2Ab9B96Ab638Be1125DB0c0158FCe7",
} as const;

/**
 * The mainnet trial: its limits, per `heph-tensorgrid-brief.md` §6. A test keeps these equal to
 * what is actually asked for or spent.
 */
export const TENSORGRID_TRIAL = {
  /** Total USDG this trial may ever send to TensorGrid. */
  budgetCap: 500_000n,
  /** The API key never holds more prepaid credit than this at once. */
  creditCap: 100_000n,
  /** Minimum top-up TensorGrid accepts, per its own docs. */
  minTopUp: 10_000n,
} as const;

/** The label shown wherever a vendor receipt record appears, per `heph-tensorgrid-brief.md` §4 item E. */
export const TENSORGRID_RECEIPT_LABEL =
  "Anchored by the vendor's relayer. HEPH checked the hash, not the content.";
