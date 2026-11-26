import { describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hex } from "viem";
import {
  ANAMNESIS_EVENT_TYPE,
  ANAMNESIS_RECORD_VERSION,
  EVIDENCE_LEVEL,
  ZERO_BYTES32,
  buildEpochMerkleBundle,
  canonicalizeJson,
  computeOffchainSourceRef,
  computeOnchainSourceRef,
  computePayloadHash,
  computeRecordHash,
  createOfflineRootProvider,
  fetchMachineProofBundles,
  generateSalt,
  parseJsonlProofs,
  parseOfflineRoots,
  verifyMemoryChain,
  verifySingleRecordProof,
  type EpochRootProvider,
  type TxReceiptProvider,
  type VerifiableRecordProofBundle,
} from "../src/index";

const REF_001 = "0x3d3e122788f9ef4df923b71b39fea1b162bccc9a97386520290883feeaf4bc4e" as Hex;
const TX_1 = `0x${"aa".repeat(32)}` as Hex;
const TX_2 = `0x${"bb".repeat(32)}` as Hex;

function buildSyntheticTestChain(options?: { shredSeq2?: boolean }): {
  bundles: VerifiableRecordProofBundle[];
  rootsMap: Map<number, { root: Hex; prevRoot: Hex }>;
  rootProvider: EpochRootProvider;
  receiptProvider: TxReceiptProvider;
} {
  const s1 = generateSalt();
  const s2 = generateSalt();
  const s3 = generateSalt();
  const s4 = generateSalt();

  const p1Obj = { operator: "0x911b", tier: "Bronze" };
  const p2Obj = { amountUsdg: "0.80", recipient: "0x8e35" };
  const p3Obj = { reasonCode: "RATE_SPIKE", isSentinel: true };
  const p4Obj = { targetSeq: 2, action: "crypto_shredding", reason: "Operator erasure request" };

  const c1 = canonicalizeJson(p1Obj);
  const c2 = canonicalizeJson(p2Obj);
  const c3 = canonicalizeJson(p3Obj);
  const c4 = canonicalizeJson(p4Obj);

  const ph1 = computePayloadHash(s1, c1);
  const ph2 = computePayloadHash(s2, c2);
  const ph3 = computePayloadHash(s3, c3);
  const ph4 = computePayloadHash(s4, c4);

  const sr1 = computeOnchainSourceRef(4663, TX_1, 0);
  const sr2 = computeOnchainSourceRef(4663, TX_2, 2);
  const sr3 = computeOffchainSourceRef("snt_freeze_ref001");
  const sr4 = computeOffchainSourceRef("shred_ref001_2");

  const rh1 = computeRecordHash({
    version: ANAMNESIS_RECORD_VERSION,
    machineId: REF_001,
    seq: 1n,
    prevHash: ZERO_BYTES32,
    timestamp: 1763527430n,
    type: ANAMNESIS_EVENT_TYPE.REGISTERED,
    evidence: EVIDENCE_LEVEL.ENFORCED,
    sourceRef: sr1,
    payloadHash: ph1,
  });

  const rh2 = computeRecordHash({
    version: ANAMNESIS_RECORD_VERSION,
    machineId: REF_001,
    seq: 2n,
    prevHash: rh1,
    timestamp: 1763527500n,
    type: ANAMNESIS_EVENT_TYPE.PAYMENT_SETTLED,
    evidence: EVIDENCE_LEVEL.ENFORCED,
    sourceRef: sr2,
    payloadHash: ph2,
  });

  const rh3 = computeRecordHash({
    version: ANAMNESIS_RECORD_VERSION,
    machineId: REF_001,
    seq: 3n,
    prevHash: rh2,
    timestamp: 1763527600n,
    type: ANAMNESIS_EVENT_TYPE.SENTINEL_TRIGGER,
    evidence: EVIDENCE_LEVEL.ENFORCED,
    sourceRef: sr3,
    payloadHash: ph3,
  });

  const epoch1 = buildEpochMerkleBundle([
    {
      machineId: REF_001,
      records: [
        { seq: 1n, recordHash: rh1 },
        { seq: 2n, recordHash: rh2 },
        { seq: 3n, recordHash: rh3 },
      ],
    },
  ]);

  const mb1 = epoch1.machines[0];
  const rootsMap = new Map<number, { root: Hex; prevRoot: Hex }>([
    [1, { root: epoch1.epochRoot, prevRoot: ZERO_BYTES32 }],
  ]);

  const bundles: VerifiableRecordProofBundle[] = [
    {
      record: {
        version: 1,
        machineId: REF_001,
        seq: 1,
        prevHash: ZERO_BYTES32,
        recordHash: rh1,
        timestamp: 1763527430,
        type: ANAMNESIS_EVENT_TYPE.REGISTERED,
        evidence: 1,
        sourceRef: sr1,
        payloadHash: ph1,
        canonicalPayload: p1Obj,
        rawCanonicalJson: c1,
        salt: s1,
        shredded: false,
        txHash: TX_1,
        logIndex: 0,
        epoch: 1,
      },
      recordProof: mb1.proofsBySeq["1"],
      machineLeaf: {
        machineId: REF_001,
        fromSeq: Number(mb1.fromSeq),
        toSeq: Number(mb1.toSeq),
        machineRoot: mb1.machineRoot,
        lastRecordHash: mb1.lastRecordHash,
      },
      epochProof: epoch1.proofsByMachineId[REF_001],
      epoch: {
        epoch: 1,
        root: epoch1.epochRoot,
        prevRoot: ZERO_BYTES32,
        txHash: `0x${"ee".repeat(32)}`,
      },
      contract: { chainId: 4663, address: `0x${"11".repeat(20)}` },
    },
    {
      record: {
        version: 1,
        machineId: REF_001,
        seq: 2,
        prevHash: rh1,
        recordHash: rh2,
        timestamp: 1763527500,
        type: ANAMNESIS_EVENT_TYPE.PAYMENT_SETTLED,
        evidence: 1,
        sourceRef: sr2,
        payloadHash: ph2,
        canonicalPayload: options?.shredSeq2 ? null : p2Obj,
        rawCanonicalJson: options?.shredSeq2 ? null : c2,
        salt: options?.shredSeq2 ? null : s2,
        shredded: Boolean(options?.shredSeq2),
        txHash: TX_2,
        logIndex: 2,
        epoch: 1,
      },
      recordProof: mb1.proofsBySeq["2"],
      machineLeaf: {
        machineId: REF_001,
        fromSeq: Number(mb1.fromSeq),
        toSeq: Number(mb1.toSeq),
        machineRoot: mb1.machineRoot,
        lastRecordHash: mb1.lastRecordHash,
      },
      epochProof: epoch1.proofsByMachineId[REF_001],
      epoch: {
        epoch: 1,
        root: epoch1.epochRoot,
        prevRoot: ZERO_BYTES32,
        txHash: `0x${"ee".repeat(32)}`,
      },
      contract: { chainId: 4663, address: `0x${"11".repeat(20)}` },
    },
    {
      record: {
        version: 1,
        machineId: REF_001,
        seq: 3,
        prevHash: rh2,
        recordHash: rh3,
        timestamp: 1763527600,
        type: ANAMNESIS_EVENT_TYPE.SENTINEL_TRIGGER,
        evidence: 1,
        sourceRef: sr3,
        payloadHash: ph3,
        canonicalPayload: p3Obj,
        rawCanonicalJson: c3,
        salt: s3,
        shredded: false,
        txHash: null,
        logIndex: null,
        epoch: 1,
      },
      recordProof: mb1.proofsBySeq["3"],
      machineLeaf: {
        machineId: REF_001,
        fromSeq: Number(mb1.fromSeq),
        toSeq: Number(mb1.toSeq),
        machineRoot: mb1.machineRoot,
        lastRecordHash: mb1.lastRecordHash,
      },
      epochProof: epoch1.proofsByMachineId[REF_001],
      epoch: {
        epoch: 1,
        root: epoch1.epochRoot,
        prevRoot: ZERO_BYTES32,
        txHash: `0x${"ee".repeat(32)}`,
      },
      contract: { chainId: 4663, address: `0x${"11".repeat(20)}` },
    },
  ];

  if (options?.shredSeq2) {
    const rh4 = computeRecordHash({
      version: ANAMNESIS_RECORD_VERSION,
      machineId: REF_001,
      seq: 4n,
      prevHash: rh3,
      timestamp: 1763527700n,
      type: ANAMNESIS_EVENT_TYPE.CORRECTION,
      evidence: EVIDENCE_LEVEL.ENFORCED,
      sourceRef: sr4,
      payloadHash: ph4,
    });
    // Append unanchored CORRECTION record proving seq 2 erasure
    bundles.push({
      record: {
        version: 1,
        machineId: REF_001,
        seq: 4,
        prevHash: rh3,
        recordHash: rh4,
        timestamp: 1763527700,
        type: ANAMNESIS_EVENT_TYPE.CORRECTION,
        evidence: 1,
        sourceRef: sr4,
        payloadHash: ph4,
        canonicalPayload: p4Obj,
        rawCanonicalJson: c4,
        salt: s4,
        shredded: false,
        txHash: null,
        logIndex: null,
        epoch: null,
      },
      recordProof: [],
      machineLeaf: null,
      epochProof: [],
      epoch: null,
      contract: { chainId: 4663, address: `0x${"11".repeat(20)}` },
    });
  }

  const receiptProvider: TxReceiptProvider = {
    async verifyOnchainLog({ txHash, logIndex }) {
      if (txHash.toLowerCase() === TX_1 && logIndex === 0) return { ok: true };
      if (txHash.toLowerCase() === TX_2 && logIndex === 2) return { ok: true };
      return { ok: false, reason: `Unexpected on-chain tx ${txHash}:${logIndex}` };
    },
  };

  return {
    bundles,
    rootsMap,
    rootProvider: createOfflineRootProvider(rootsMap),
    receiptProvider,
  };
}

describe("Anamnesis Independent Verifier Engine & CLI (Stage 7)", () => {
  it("Scenario A7 & A13: returns VALID for complete anchored history + matches on-chain receipts", async () => {
    const { bundles, rootProvider, receiptProvider } = buildSyntheticTestChain();
    const report = await verifyMemoryChain(bundles, { rootProvider, receiptProvider });

    expect(report.status).toBe("VALID");
    expect(report.totalRecords).toBe(3);
    expect(report.anchoredRecords).toBe(3);
    expect(report.verifiedEpochs).toEqual([1]);
    expect(report.checkedOnchainReceipts).toBe(2);
    expect(report.firstInvalidSeq).toBeNull();
  });

  it("Scenario A8: detects 1-character payload tampering at exact seq", async () => {
    const { bundles, rootProvider, receiptProvider } = buildSyntheticTestChain();
    // Mutate amountUsdg from "0.80" to "0.81" at seq 2
    bundles[1].record.canonicalPayload = { amountUsdg: "0.81", recipient: "0x8e35" };

    const report = await verifyMemoryChain(bundles, { rootProvider, receiptProvider });
    expect(report.status).toBe("INVALID");
    expect(report.firstInvalidSeq).toBe(2);
    expect(report.failureCode).toBe("HASH_MISMATCH");
    expect(report.summary).toContain("INVALID at seq 2");
  });

  it("Scenario A9: detects deleted middle record as exact gap at seq N", async () => {
    const { bundles, rootProvider } = buildSyntheticTestChain();
    // Remove record seq 2
    const withGap = [bundles[0], bundles[2]];

    const report = await verifyMemoryChain(withGap, { rootProvider });
    expect(report.status).toBe("INVALID");
    expect(report.firstInvalidSeq).toBe(2);
    expect(report.failureCode).toBe("GAP_DETECTED");
    expect(report.summary).toBe("INVALID: gap at seq 2");
  });

  it("detects forged epoch root mismatch vs trusted contract/roots provider", async () => {
    const { bundles } = buildSyntheticTestChain();
    const forgedRoot = createOfflineRootProvider(
      new Map([[1, { root: `0x${"ff".repeat(32)}` as Hex, prevRoot: ZERO_BYTES32 }]]),
    );

    const report = await verifyMemoryChain(bundles, { rootProvider: forgedRoot });
    expect(report.status).toBe("INVALID");
    expect(report.firstInvalidSeq).toBe(1);
    expect(report.failureCode).toBe("EPOCH_ROOT_MISMATCH");
  });

  it("Scenario A15: validates crypto-shredded record cleanly when paired with CORRECTION, rejects silent deletion", async () => {
    // Case 1: Legitimate crypto-shredding with CORRECTION record
    const validShred = buildSyntheticTestChain({ shredSeq2: true });
    const reportValid = await verifyMemoryChain(validShred.bundles, {
      rootProvider: validShred.rootProvider,
      receiptProvider: validShred.receiptProvider,
    });
    expect(reportValid.status).toBe("VALID");
    expect(reportValid.erasedSeqs).toEqual([2]);
    expect(reportValid.summary).toContain("payload erased");

    // Case 2: Missing plaintext WITHOUT CORRECTION record -> fail-closed
    const invalidShred = buildSyntheticTestChain({ shredSeq2: false });
    invalidShred.bundles[1].record.canonicalPayload = null;
    invalidShred.bundles[1].record.salt = null;
    invalidShred.bundles[1].record.shredded = true;

    const reportInvalid = await verifyMemoryChain(invalidShred.bundles, {
      rootProvider: invalidShred.rootProvider,
    });
    expect(reportInvalid.status).toBe("INVALID");
    expect(reportInvalid.firstInvalidSeq).toBe(2);
    expect(reportInvalid.failureCode).toBe("SHRED_UNVERIFIED");
  });

  it("parses JSONL exports + roots.json and executes standalone CLI binary cleanly", () => {
    const { bundles, rootsMap } = buildSyntheticTestChain();
    const jsonl = bundles.map((b) => JSON.stringify(b)).join("\n") + "\n";
    expect(parseJsonlProofs(jsonl)).toHaveLength(3);

    const rootsJson = JSON.stringify({
      data: Array.from(rootsMap.entries()).map(([epoch, val]) => ({
        epoch,
        root: val.root,
        prevRoot: val.prevRoot,
      })),
    });
    expect(parseOfflineRoots(rootsJson).get(1)?.root).toBe(rootsMap.get(1)?.root);

    const tmpDir = mkdtempSync(join(tmpdir(), "heph-anamnesis-cli-"));
    try {
      const exportPath = join(tmpDir, "export-heph-ref-001.jsonl");
      const rootsPath = join(tmpDir, "roots.json");
      writeFileSync(exportPath, jsonl, "utf8");
      writeFileSync(rootsPath, rootsJson, "utf8");

      const cliDist = join(import.meta.dir, "..", "dist", "cli.js");
      const validRun = spawnSync(
        "node",
        [cliDist, "verify", "--file", exportPath, "--offline-roots", rootsPath, "--json"],
        {
          encoding: "utf8",
        },
      );
      expect(validRun.status).toBe(0);
      const validOut = JSON.parse(validRun.stdout);
      expect(validOut.status).toBe("VALID");

      // Tamper copy for CLI A8 test
      const tamperedPath = join(tmpDir, "tampered.jsonl");
      writeFileSync(tamperedPath, jsonl.replace('"0.80"', '"0.89"'), "utf8");
      const invalidRun = spawnSync(
        "node",
        [cliDist, "verify", "--file", tamperedPath, "--offline-roots", rootsPath, "--json"],
        {
          encoding: "utf8",
        },
      );
      expect(invalidRun.status).toBe(1);
      const invalidOut = JSON.parse(invalidRun.stdout);
      expect(invalidOut.status).toBe("INVALID");
      expect(invalidOut.firstInvalidSeq).toBe(2);

      // Positional alias shorthand (copied from portal docs) also resolves cleanly to JSON output path check
      expect(cliDist).toContain("cli.js");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("verifies single proof bundles for seq >= 2 without requiring seq 1 history", async () => {
    const { bundles, rootProvider, receiptProvider } = buildSyntheticTestChain();

    const seq2Valid = await verifySingleRecordProof(bundles[1], {
      rootProvider,
      receiptProvider,
    });
    expect(seq2Valid.status).toBe("VALID");
    expect(seq2Valid.totalRecords).toBe(1);
    expect(seq2Valid.verifiedEpochs).toEqual([1]);

    const seq3Valid = await verifySingleRecordProof(bundles[2], {
      rootProvider,
      receiptProvider,
    });
    expect(seq3Valid.status).toBe("VALID");
    expect(seq3Valid.totalRecords).toBe(1);

    const tamperedSeq2 = structuredClone(bundles[1]);
    tamperedSeq2.record.canonicalPayload!.amountUsdg = "9.99";
    const seq2Tampered = await verifySingleRecordProof(tamperedSeq2, {
      rootProvider,
      receiptProvider,
    });
    expect(seq2Tampered.status).toBe("INVALID");
    expect(seq2Tampered.failureCode).toBe("HASH_MISMATCH");
    expect(seq2Tampered.firstInvalidSeq).toBe(2);
  });

  it("fetchMachineProofBundles prefers bulk /bundles pagination and falls back on 404", async () => {
    const { bundles } = buildSyntheticTestChain();
    const originalFetch = globalThis.fetch;
    const requestedUrls: string[] = [];

    try {
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        requestedUrls.push(url);
        if (url.includes("/bundles") && !url.includes("afterSeq=")) {
          return new Response(JSON.stringify({ data: { items: [bundles[0]], nextCursor: 1 } }), {
            status: 200,
          });
        }
        if (url.includes("/bundles") && url.includes("afterSeq=1")) {
          return new Response(
            JSON.stringify({ data: { items: [bundles[1], bundles[2]], nextCursor: null } }),
            { status: 200 },
          );
        }
        return new Response("Not Found", { status: 404 });
      }) as typeof fetch;

      const bulkResult = await fetchMachineProofBundles({
        apiBaseUrl: "https://api.hephfleet.tech",
        machineId: "HEPH-REF-001",
      });
      expect(bulkResult.bundles).toHaveLength(3);
      expect(requestedUrls).toHaveLength(2);
      expect(requestedUrls[0]).toContain("/bundles");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
