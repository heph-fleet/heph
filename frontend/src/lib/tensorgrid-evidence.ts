/**
 * The evidence shown on `/integrations/tensorgrid`. Fill it only with what really happened on
 * mainnet: a scenario counts as passed only with a transaction or an observed result, and
 * `test/tensorgrid-evidence.test.ts` refuses anything else.
 *
 * This is the "TensorGrid → LIVE" trial (10 Dec 2026), run
 * with the Bazaar machine account paying from its own funds.
 */

export type ScenarioStatus = "not_run" | "passed" | "failed";

export interface Scenario {
  id: string;
  title: string;
  /** What should happen. */
  expected: string;
  status: ScenarioStatus;
  optional?: boolean;
  txHash?: string;
  /** What was observed, for steps without a transaction (a refusal, for example). */
  observed?: string;
  /** A plain remark that is not evidence, such as "Not run in this trial." */
  note?: string;
}

export interface ReceiptEvidence {
  jobId: string;
  product: string;
  chargedUsdg: string;
  leaf: string;
  anchorTx: string;
  /** `POST /receipts/recompute` on the real fields, independent of TensorGrid's own `leaf_matches`. */
  recomputeMatches: boolean;
  /** The same fields with one character flipped produce a different leaf. */
  tamperedLeafDiffers: boolean;
}

export interface FreezeEvidence {
  freezeTx: string;
  unfreezeTx: string;
  /** HEPH's own pre-spend registry read, before TensorGrid is ever contacted. */
  ownRegistryRefusal: string;
  /** TensorGrid's own, separate reaction — proof it listens for the event, not just the registry. */
  vendorIndependentRefusal: string;
  resumeConfirmed: boolean;
}

export interface TensorGridEvidence {
  account: string | null;
  machineId: string | null;
  scenarios: Scenario[];
  receipt: ReceiptEvidence | null;
  freeze: FreezeEvidence | null;
}

const planned = (id: string, title: string, expected: string, optional = false): Scenario => ({
  id,
  title,
  expected,
  status: "not_run",
  ...(optional ? { optional } : {}),
});

export const TENSORGRID_EVIDENCE: TensorGridEvidence = {
  account: "0x21269fCBA3209119049F57E226CF265Baa054133",
  machineId: "0x4ecb144aa17c8ee641134d153e81d83f76c563a45617c020b3efcb13d9595f6f",
  scenarios: [
    {
      ...planned(
        "T1",
        "Check the pay address and relayer against Blockscout and the official docs",
        "They match and belong to TensorGrid",
      ),
      status: "passed",
      observed:
        "pay_to and the network confirmed live via the public, unauthenticated GET /api/v1/health: pay_to 0x787b6dDE608ce1AF50789b39825234E398715b51, chain_id 4663, asset USDG — matches the expected values and HEPH's own SSOT for the USDG address. The relayer address (0x893D3cC53d2Ab9B96Ab638Be1125DB0c0158FCe7) was cross-checked against the sender of both real anchor transactions below (T7, T12), rather than looked up separately in Blockscout's UI.",
    },
    {
      ...planned(
        "T2",
        "A machine with no active TensorGrid vendor tries to pay",
        "Refused at the account",
      ),
      status: "passed",
      txHash: "0x2a41bdb89bfb28112f78fa96b11644a9e2feb27f6cfee9ca2607f73d9ccd53f6",
      observed:
        "The vendor was already registered on-chain (setVendor, T3), so a reversible stand-in was used instead of reverting the whole registration: setVendorRecipient(tensorgrid, pay_to, false) — a toggle separate from the spending caps, same account-level control that keeps a recipient mapped to a vendor at all. A session-key payment then reverted RecipientNotAllowed(0x787b6dDE608ce1AF50789b39825234E398715b51), onchain, no USDG moved. The mapping was restored (setVendorRecipient(..., true)) immediately after.",
    },
    {
      ...planned(
        "T3",
        "The operator activates the vendor with a cap",
        "Tx succeeds; the cap is recorded",
      ),
      status: "passed",
      txHash: "0xbb17865ecb6140f3a7166af133e60f8cfdfda4a8899bc9e4b448881d2039dff5",
      observed:
        "setVendor(tensorgrid, perPayment: 0.05 USDG, daily: 0.15 USDG) succeeded on-chain, and a VENDOR_ENABLED Anamnesis record was confirmed live (GET /v1/bazaar/machines/{machineId}), derived automatically from the on-chain event — no vendor-specific code needed, the same mechanism that makes T13 work.",
    },
    {
      ...planned("T4", "ERC-1271 sign-in", "Succeeds; the message is recorded (chain 4663)"),
      status: "passed",
      observed:
        'Signed in on Robinhood Chain, the account\'s home chain. The captured SIWE/EIP-4361 challenge text explicitly states "Chain ID: 4663". isValidSignature accepted an EIP-712-wrapped digest, not a plain personal_sign signature — fixing this was the first of five HEPH-side bugs found during this trial.',
    },
    {
      ...planned(
        "T5",
        "The machine transfers USDG to the treasury",
        "Tx from the machine account; credits arrive",
      ),
      status: "passed",
      txHash: "0xd590a53dc84f0178eadc176bb409493bf77defb3dcc7b1da3c1653b75d093344",
      observed:
        "0.02 USDG transferred over a real ERC-4337 UserOperation (0.05 was planned; see the changes listed on this page). Credits were attributed to the sending account automatically, confirmed by a status check, with no separate claim needed.",
    },
    {
      ...planned(
        "T6",
        "The machine transfers 0.06 USDG, over the 0.05 cap",
        "Refused at the account",
      ),
      status: "passed",
      txHash: "0x8ebf4bb407bc4565318ee746188ca7e3cb81fdf45fcbf41f77a16f5301bd6818",
      observed:
        "Reverted on-chain: AmountOutsideLimit(60000, 50000) — the account's own per-vendor cap, enforced before TensorGrid was ever contacted. No USDG moved.",
    },
    {
      ...planned("T7", "A paid job", "Output is received; credits decrease"),
      status: "passed",
      txHash: "0x94e1ce19974766ba0f054d53a0438f7bae7a0edffcdf60913b924ccb744a3c42",
      observed:
        'qgrid-draw job job_PwLLEGSndBOm, result "coin: tails", charged 0.0022 USDG from the credit balance.',
    },
    {
      ...planned(
        "T8",
        "The receipt hash appears in the relayer's transaction",
        "Found and matches; the receipt is recorded",
      ),
      status: "passed",
      observed:
        "The receipt leaf (0x4e9abb2eeb575f044f2739bdfc06774d804bc90640f6b1a8e35e2a98e78bf831) was found in the anchor transaction's calldata (0x54475231 + leaf), matching exactly. HEPH's own /receipt route recorded this as a VENDOR_RECEIPT Anamnesis event. The first live record (for this job) was found to also carry the job's own output, against the rule that this record holds no job input or output — a real bug, fixed in the code for every record after it, and the already-written record has since been crypto-shredded (see the changes listed on this page).",
    },
    {
      ...planned(
        "T9",
        "The receipt hash is altered by one character",
        "Does not match; not recorded as valid",
      ),
      status: "passed",
      observed:
        "The real fields from job_PwLLEGSndBOm were recomputed via the free, public POST /receipts/recompute: unmodified, matches: true with the leaf identical to the anchored one; with one character of circuit_hash flipped, matches: false with an entirely different leaf. TensorGrid's own public fields_committed listing (GET /random/draws/{leaf}) independently confirmed the exact field set used.",
    },
    {
      ...planned("T10", "Freeze the machine", "API access is refused; the time is recorded"),
      status: "passed",
      txHash: "0x4f06563bc1d3c8c1d1df813ac0dfd451e1c614453b9e20c1dc2ae39657c64c0d",
      observed:
        "A draw attempt while frozen was refused 409 MACHINE_FROZEN by HEPH's own pre-check, before TensorGrid was ever contacted. Exact sub-second timing was not measured here — unlike OffRouter's push-based pause, TensorGrid's own mechanism is pull/event-based with no single backend reaction to time.",
    },
    {
      ...planned(
        "T11",
        "While frozen, the machine tries to top up",
        "Refused at the account; no transaction",
      ),
      status: "passed",
      txHash: "0x5bdaae741a1bd8b45e49c90792062eb4efc9e8f4c8377da045b08703a0299662",
      observed:
        "Reverted on-chain: MachineFrozen() — pay()'s own kill-switch check, before any call to TensorGrid. No USDG moved.",
    },
    {
      ...planned("T12", "Unfreeze, then the owner resumes, then a job again", "Succeeds"),
      status: "passed",
      txHash: "0x408a0f2250bb5e1afbf75fe822ab1615ebd76cdb617f28c9ad3cd90d116f1066",
      observed:
        'After unfreezing on-chain, TensorGrid\'s own account stayed independently "stopped" (403 account_stopped on the next draw) until an explicit owner-session resume — proof it listens for MachineFrozen itself, not just a per-spend registry read. After resuming, a draw succeeded again: job_ae7e5npGan4t, "coin: heads".',
    },
    {
      ...planned(
        "T13",
        "/stats and /bazaar/tensorgrid",
        "The purchase appears as a machine purchase",
      ),
      status: "passed",
      observed:
        'GET /v1/bazaar/stats confirms it: tensorgrid.purchases: 1, totalUsdg: "0.02", receiptsVerified: 1, with the recorded txHash matching T5 exactly — picked up automatically from the account\'s own VendorPaid event, with no vendor-specific code written for this. The frontend storefront page /bazaar/tensorgrid returns 200; the backend has no route at that exact path, which is expected, since per-vendor pages are served by the frontend, not a dedicated backend endpoint.',
    },
    {
      ...planned(
        "T14",
        "Refund the remaining credits",
        "Refund transaction to the machine account",
        true,
      ),
      status: "not_run",
      note: 'Requested (POST /api/v1/account/withdrawals, amount_usdc 0.0156, the full balance) and accepted — withdrawal id wd_HY1AmUUVsk8, state "pending", to the machine\'s own account. TensorGrid processes withdrawals in roughly 24 hours, so the exact success condition (a refund transaction) has not landed onchain yet at the time this was written; kept as not_run until that transaction is confirmed, rather than counted as passed on the strength of the request alone.',
    },
  ],
  receipt: {
    jobId: "job_PwLLEGSndBOm",
    product: "qgrid-draw",
    chargedUsdg: "0.0022",
    leaf: "0x4e9abb2eeb575f044f2739bdfc06774d804bc90640f6b1a8e35e2a98e78bf831",
    anchorTx: "0x94e1ce19974766ba0f054d53a0438f7bae7a0edffcdf60913b924ccb744a3c42",
    recomputeMatches: true,
    tamperedLeafDiffers: true,
  },
  freeze: {
    freezeTx: "0x4f06563bc1d3c8c1d1df813ac0dfd451e1c614453b9e20c1dc2ae39657c64c0d",
    unfreezeTx: "0x3d35326e41eae89452a49d458f0b885e031f746d0b1e569bd340153a63d49160",
    ownRegistryRefusal: "409 MACHINE_FROZEN, before TensorGrid was contacted at all.",
    vendorIndependentRefusal:
      "403 account_stopped, from TensorGrid itself, even after HEPH's own unfreeze — proof it listens for MachineFrozen in real time, not just a per-spend registry read.",
    resumeConfirmed: true,
  },
};

export type Progress = "not_run" | "in_progress" | "issues" | "completed";

/** Completed only when every required scenario passed. */
export function evidenceProgress(scenarios: Scenario[]) {
  const required = scenarios.filter((scenario) => !scenario.optional);
  const passed = required.filter((scenario) => scenario.status === "passed").length;
  const failed = scenarios.filter((scenario) => scenario.status === "failed").length;
  const ran = scenarios.some((scenario) => scenario.status !== "not_run");
  const progress: Progress = !ran
    ? "not_run"
    : failed
      ? "issues"
      : passed === required.length
        ? "completed"
        : "in_progress";
  return { progress, passed, failed, required: required.length };
}

export const PROGRESS_LABEL: Record<Progress, string> = {
  not_run: "NOT RUN YET",
  in_progress: "IN PROGRESS",
  issues: "RUN WITH FAILURES",
  completed: "COMPLETED ON MAINNET",
};

/** What a reader must not conclude, given the evidence shown. */
export function limitations(evidence: TensorGridEvidence): string[] {
  const list = [
    "HEPH verifies that the receipt's hash recomputes from its own fields and that the anchor transaction commits to it, not that TensorGrid computed the hash honestly in the first place. TensorGrid does not use an enclave, so this is a weaker guarantee than OffRouter's signed attestation.",
  ];
  if (!evidence.receipt) list.push("No mainnet receipt is shown yet.");
  list.push(
    "T14 (refund of remaining credits, optional) was requested and accepted by TensorGrid, but its refund transaction had not landed onchain at the time this was written — TensorGrid processes withdrawals in roughly 24 hours. See the changes listed on this page.",
  );
  list.push(
    "The account contract was reviewed by its authors only. It has not been independently audited.",
  );
  return list;
}

/** Where this trial differs from the plan. */
export const CHANGES_FROM_BRIEF = [
  "The funding transfer (T5) used 0.02 USDG, not the 0.05 USDG originally planned — both are well within every cap, and the amount makes no difference to what the test proves.",
  "T2 was run with a reversible stand-in rather than the exact planned setup: the vendor was already registered on-chain before this scenario was checked against its exact wording, so instead of reverting the whole registration, only the recipient's mapping (setVendorRecipient) was toggled off, the payment attempt refused (RecipientNotAllowed), and the mapping toggled back on.",
  "T14 (refund, optional) was run — the withdrawal request was accepted — but TensorGrid processes it in roughly 24 hours, so the transaction itself had not been confirmed at the time this was written.",
  "The VENDOR_RECEIPT record written for the first job carried the job's own output (its answer and raw measurement counts), against the explicit 'no input or output' rule for that record. Found on a careful re-read of the requirements, not by the original implementation review. Fixed in the code for every record after it; the one already written was crypto-shredded (its payload erased, hash chain left intact) once a corrected, safe way to do so was built and run.",
];
