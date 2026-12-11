/**
 * OffRouter, a third-party inference vendor (proof of concept, not announced).
 * The treasury was read from `GET /v1/keys/transfer` on 1 Dec 2026. It is pinned here so that
 * a changed answer from the service can never redirect a payment.
 */
export const OFFROUTER_CONFIG = {
  baseUrl: "https://offrouter.org",
  chainId: 4663,
  treasury: "0x83729882916358BA0136999eD05F64F63E7CE0bb",
  /**
   * Enclave software releases seen before (sha256 of the measured compose). A new one does
   * not fail a receipt; it is reported as unknown so that someone looks.
   */
  knownComposeHashes: ["f7136328f40a78a102ecebf9ccdbfd5cdf7f446fb42ddfe0b41e3dc8ddd7ace1"],
} as const;

/**
 * The mainnet trial: its wallets (public addresses) and limits. The limits mirror
 * `contracts/script/SetupOffRouterMachine.s.sol`; a test keeps the two equal.
 */
export const OFFROUTER_TRIAL = {
  operator: "0x02045c0c0743E893eD6d9E731311B948dD1Ef27b",
  /** Session key set 10 Dec 2026 (`ORL-010`), valid until 2027-01-08T04:09:54Z. */
  robot: "0xa4084F4177C6aDA02ec68aDebB0325292A92bb67",
  relayer: "0x5C61Fc0e1CadeEbd05C35EBC98776e2c48164840",
  /** USDG units (6 decimals). */
  perPayment: 50_000n,
  dailyLimit: 150_000n,
  accountFloat: 200_000n,
  creditTarget: 500_000n,
  maxRegistrationFee: 2_000_000n,
  gasBudgetWei: 100_000_000_000_000n,
} as const;

/** The label shown wherever a vendor receipt record appears. */
export const OFFROUTER_RECEIPT_LABEL =
  "Signed by OffRouter's enclave. HEPH verified the signature, not the content.";
