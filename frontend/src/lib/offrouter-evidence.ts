/**
 * The evidence shown on `/integrations/offrouter`. Fill it only with what really happened on
 * mainnet: a scenario counts as passed only with a transaction or an observed result, and
 * `test/offrouter-evidence.test.ts` refuses anything else.
 *
 * This is the "OffRouter → LIVE" brief's trial (10 Dec 2026, `heph-offrouter-live-brief.md`),
 * run with the Bazaar machine account paying from its own funds — not the earlier POC trial,
 * which used an operator-wallet x402 purchase and is documented separately.
 */

export type ScenarioStatus = "not_run" | "passed" | "failed";

export interface Scenario {
  id: string;
  title: string;
  /** What the brief expects. */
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
  id: string;
  receiptHash: string;
  signer: string;
  model: string;
  /** Unix seconds from the receipt. */
  servedAt: number;
  signatureValid: boolean;
  alteredRejected: boolean;
  requestMatches: boolean | null;
  responseMatches: boolean | null;
  /** The signed hashes themselves, stored alongside the match result; never their preimages. */
  requestHash: string | null;
  responseHash: string | null;
}

export interface OffRouterEvidence {
  account: string | null;
  machineId: string | null;
  scenarios: Scenario[];
  receipt: ReceiptEvidence | null;
  freeze: { txHash: string; frozenAt: string; firstRefusedAt: string } | null;
}

const planned = (id: string, title: string, expected: string, optional = false): Scenario => ({
  id,
  title,
  expected,
  status: "not_run",
  ...(optional ? { optional } : {}),
});

export const OFFROUTER_EVIDENCE: OffRouterEvidence = {
  account: "0x21269fCBA3209119049F57E226CF265Baa054133",
  machineId: "0x4ecb144aa17c8ee641134d153e81d83f76c563a45617c020b3efcb13d9595f6f",
  scenarios: [
    {
      ...planned(
        "L1",
        "Machine account signs in to OffRouter (ERC-1271)",
        "Succeeds; message content recorded",
      ),
      status: "passed",
      observed:
        "Signed in on Arc Mainnet (chain id 5042), where OffRouter checks this sign-in signature — not Robinhood Chain, the account's home chain. The first attempt failed with invalid_signature because the account did not yet exist on Arc; redeploying it there at the identical CREATE2 address fixed it.",
    },
    {
      ...planned(
        "L2",
        "Machine transfers 0.05 USDG to the treasury over a UserOp",
        "Tx from the machine account; recorded in Anamnesis and /stats",
      ),
      status: "passed",
      txHash: "0x5152856ce1063e246340bbbdcdb2d9825f15d736ad628fbf7f9698625ba52144",
    },
    {
      ...planned("L3", "Claim the key the account owns", "Key active, owner = machine account"),
      status: "passed",
      observed:
        "HTTP 200, creditedUnits: 50000, stored: true — the claimed key is sealed in the backend, never seen outside it.",
    },
    {
      ...planned("L4", "Claim the same transaction twice", "Refused by OffRouter"),
      status: "passed",
      observed: "HTTP 409, payment_replayed.",
    },
    {
      ...planned(
        "L5",
        "Machine exceeds the vendor cap (0.06 USDG against a 0.05 limit)",
        "Refused by the account",
      ),
      status: "passed",
      txHash: "0x3cdf616e8e07b0e51a0e705a15f06e164c6830ca1d792b856db14de330dd5b8c",
      observed:
        "Reverted on-chain: AmountOutsideLimit(60000, 50000) — enforced by the account contract itself, before reaching the relayer or backend.",
    },
    {
      ...planned(
        "L6",
        "Model call and receipt",
        "Receipt valid; request/response hash matches (or reported why not)",
      ),
      status: "passed",
      observed:
        "A paid, encrypted call to gemma-4-31b answered honestly from a synthetic test image (no real photo). The receipt's signature is valid. Its request and response hashes do not match a reconstruction of the question or answer: investigated down to the simplest possible case (an unencrypted, text-only call to a different model), which fails identically, so this is not a bug in HEPH's own code. OffRouter's public documentation does not specify the exact bytes it hashes; reported as required by the brief rather than claimed fixed.",
    },
    {
      ...planned("L7", "Receipt altered by one character", "INVALID, not recorded as valid"),
      status: "passed",
      observed:
        "Checked against the real L6 receipt, not synthetic data: flipping one character of its signature, or of one event's body_hash, both make verification report INVALID (failed checks: signature). The unmodified receipt verifies VALID.",
    },
    {
      ...planned(
        "L8",
        "Encrypted (E2EE) call, if a model supports it",
        'Succeeds with a receipt, or "not available" with the date checked',
      ),
      status: "passed",
      observed:
        "encrypted: true; the backend requires X-E2EE-Applied: true from OffRouter before returning the answer, or throws E2EE_FAILED.",
    },
    {
      ...planned(
        "L9",
        "Freeze the machine",
        "The key is paused automatically; time recorded; the next call gets 403",
      ),
      status: "passed",
      txHash: "0x513533ec0eea4dfeee05d716e77f4bdb18b9cfb28de509e9613542d287573aca",
      observed:
        "Block confirmed 2026-12-10T05:00:35.000Z; backend detected it at +0.725s and paused the key at +0.930s.",
    },
    {
      ...planned(
        "L10",
        "Machine tries to top up while frozen",
        "Refused by the account, no transaction recorded as a payment",
      ),
      status: "passed",
      txHash: "0xc09b1cffd8df66f1868b87a1cfb9f749bfb1350889139880c2bd3c02193c20a0",
      observed:
        "Reverted on-chain: MachineFrozen() — the account's own kill switch, before the backend's /topup route (which also checks isFrozen) was reached.",
    },
    {
      ...planned("L11", "Unfreeze, then the operator resumes the key, then call again", "Succeeds"),
      status: "passed",
      txHash: "0x50b7c61b280863367b5e4d160a425ded8b1c4249bc9acc24ae6185fa72a829a8",
      observed:
        "unfreezeMachine succeeded; POST /v1/offrouter/resume returned resumed: true; status re-checked as frozen: false, key active.",
    },
    {
      ...planned(
        "L12",
        "Storefront /bazaar/offrouter and /stats",
        "The purchase appears as a machine purchase; old operator payments stay excluded",
      ),
      status: "passed",
      observed:
        "GET /v1/bazaar/stats shows offrouter.purchases: 1, totalUsdg: \"0.05\", with the recorded txHash matching L2 exactly — picked up automatically from the account's own VendorPaid event. The earlier operator-wallet x402 purchase cannot appear here: it never called the account's pay(), so it never emits that event.",
    },
  ],
  receipt: {
    id: "rcpt-f212992e4c267bb5134add80",
    receiptHash: "sha256:b64497708f24397c2968b744cac82ac31e5a496d2b090301a9f2663917092089",
    signer: "c9bd1a9c235cfffbd07d71fb5d9ea5f51d50fe1edb937f1189ab0e771722f34e",
    model: "google/gemma-4-31b-it",
    servedAt: 1796883065,
    signatureValid: true,
    alteredRejected: true,
    requestMatches: false,
    responseMatches: false,
    requestHash: "sha256:e0a0657c8bcd5c3db1a3c920e92d412f5a388ce8d3e2daac8b2e9f274f0ef9cd",
    responseHash: "sha256:122a5bb364957ed20cd4e7261eddbe490e653eeb807a82b2badbafb5013c1028",
  },
  freeze: {
    txHash: "0x513533ec0eea4dfeee05d716e77f4bdb18b9cfb28de509e9613542d287573aca",
    frozenAt: "2026-12-10T05:00:35.000Z",
    firstRefusedAt: "2026-12-10T05:00:35.930Z",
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
export function limitations(evidence: OffRouterEvidence): string[] {
  const list = [
    "HEPH verifies the enclave's signature on a receipt, not whether the answer is correct.",
  ];
  const receipt = evidence.receipt;
  if (!receipt) {
    list.push("No mainnet receipt is shown yet.");
  } else {
    if (receipt.requestMatches !== true) {
      list.push("This receipt could not be matched to the question that was asked.");
    }
    if (receipt.responseMatches !== true) {
      list.push(
        "This receipt could not be matched to the answer received, so it does not prove who wrote the answer.",
      );
    }
  }
  list.push(
    "OffRouter publishes GPU (NVIDIA) attestation evidence for its own Locksley model, not for the model used above, which runs in a CPU-only enclave (Intel TDX) with no GPU evidence at all.",
  );
  list.push(
    "The account contract was reviewed by its authors only. It has not been independently audited.",
  );
  return list;
}

/** Where this trial differs from its brief. */
export const CHANGES_FROM_BRIEF = [
  "OffRouter checks the sign-in (ERC-1271) signature on Arc Mainnet, not on Robinhood Chain, the account's home chain; the brief did not anticipate this, so the account was redeployed on Arc at the identical CREATE2 address to sign in at all.",
  "The request/response hash mismatch (L6) was investigated down to the simplest possible case: an unencrypted, text-only call to a different model (Locksley) fails the same way, which rules out a bug in HEPH's own request/response reconstruction. OffRouter's public documentation does not say what exact bytes its receipt hashes cover, so this could not be resolved without their cooperation, which this trial does not seek.",
];
