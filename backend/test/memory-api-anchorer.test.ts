import { describe, expect, it } from "bun:test";
import { Hono } from "hono";
import type { Hex } from "viem";
import {
  ANAMNESIS_EVENT_TYPE,
  ZERO_BYTES32,
  computeMachineLeaf,
  computeOffchainSourceRef,
  verifyMerkleProof,
} from "@heph/anamnesis";
import { createSignedSessionToken } from "../src/routes/auth";
import { createMemoryRoute } from "../src/routes/memory";
import {
  advanceEpochFinality,
  createInMemoryAnchorStore,
  createViemAnchorSubmitter,
  runAnchorCycle,
  runChainIntegritySweep,
  type AnchorSubmitter,
} from "../src/services/anamnesis-anchorer";
import type {
  MemoryEpochDetail,
  MemoryGlobalStats,
  MemoryMachineSummary,
  MemoryProofBundle,
  MemoryReadStore,
  MemoryRecordDetail,
  MemoryRecordListItem,
} from "../src/services/memory-store";
import { appendMemoryRecords, createInMemoryWriterStore } from "../src/services/memory-writer";

const REF_001 = "0x3d3e122788f9ef4df923b71b39fea1b162bccc9a97386520290883feeaf4bc4e" as Hex;
const REF_002 = "0x4af66fd69d3953f6e8c829f0c2d4e3f01dc5ad8c4c359297aa2dc6f2be9e6d4e" as Hex;
const OP_ADDR = "0x911bf0fd05a53ec2d06952ee2fca8b17cbea3bad";

function createMockSubmitter(opts?: {
  failTimes?: number;
  balanceWei?: bigint;
}): AnchorSubmitter & {
  calls: Array<{ epoch: bigint; root: Hex; prevRoot: Hex; urgent: boolean }>;
} {
  const calls: Array<{ epoch: bigint; root: Hex; prevRoot: Hex; urgent: boolean }> = [];
  let remainingFailures = opts?.failTimes ?? 0;
  let onchainLatestEpoch = 0;
  let onchainLatestRoot: Hex = ZERO_BYTES32;

  return {
    calls,
    async getLatestOnchainEpoch() {
      return { epoch: onchainLatestEpoch, root: onchainLatestRoot };
    },
    async anchorEpoch(params) {
      if (remainingFailures > 0) {
        remainingFailures -= 1;
        throw new Error("RPC gas estimation timeout");
      }
      calls.push({
        epoch: params.epoch,
        root: params.root,
        prevRoot: params.prevRoot,
        urgent: params.urgent,
      });
      onchainLatestEpoch = Number(params.epoch);
      onchainLatestRoot = params.root;
      return {
        txHash: `0x${params.epoch.toString(16).padStart(64, "a")}` as Hex,
        blockNumber: 123456 + Number(params.epoch),
        gasUsed: "64200",
        gasCostUsd: "0.002",
      };
    },
    async getAnchorerBalanceWei() {
      return opts?.balanceWei ?? 100_000_000_000_000_000n;
    },
  };
}

describe("Anamnesis Anchor Orchestrator, Finality & Integrity Monitor (Stage 6)", () => {
  it("seals multiple machines into sequential epochs, anchors urgent triggers, and generates valid 2-tier proofs", async () => {
    const writerStore = createInMemoryWriterStore();
    const anchorStore = createInMemoryAnchorStore(() => writerStore.records);
    const submitter = createMockSubmitter();

    await appendMemoryRecords(writerStore, [
      {
        machineId: REF_001,
        timestamp: 1000,
        type: ANAMNESIS_EVENT_TYPE.REGISTERED,
        sourceRef: computeOffchainSourceRef("reg_1"),
        payload: { tier: "Bronze" },
        summary: "Registered",
        txHash: null,
        logIndex: null,
        blockNumber: null,
      },
      {
        machineId: REF_002,
        timestamp: 1010,
        type: ANAMNESIS_EVENT_TYPE.REGISTERED,
        sourceRef: computeOffchainSourceRef("reg_2"),
        payload: { tier: "Bronze" },
        summary: "Registered",
        txHash: null,
        logIndex: null,
        blockNumber: null,
      },
    ]);

    const cycle1 = await runAnchorCycle({ store: anchorStore, submitter, urgent: false });
    expect(cycle1.status).toBe("anchored");
    expect(cycle1.epoch).toBe(1);
    expect(cycle1.machineCount).toBe(2);
    expect(cycle1.recordCount).toBe(2);
    expect(submitter.calls[0].prevRoot).toBe(ZERO_BYTES32);
    expect(submitter.calls[0].urgent).toBe(false);

    // No unanchored records left -> idle
    const idle = await runAnchorCycle({ store: anchorStore, submitter, urgent: false });
    expect(idle.status).toBe("idle");

    // Urgent freeze event chains onto Epoch 1 root
    await appendMemoryRecords(writerStore, [
      {
        machineId: REF_001,
        timestamp: 1200,
        type: ANAMNESIS_EVENT_TYPE.FROZEN,
        sourceRef: computeOffchainSourceRef("freeze_1"),
        payload: { reasonCode: "RATE_SPIKE" },
        summary: "Frozen",
        txHash: `0x${"bb".repeat(32)}` as Hex,
        logIndex: 0,
        blockNumber: 500,
      },
    ]);

    const cycle2 = await runAnchorCycle({ store: anchorStore, submitter, urgent: true });
    expect(cycle2.status).toBe("anchored");
    expect(cycle2.epoch).toBe(2);
    expect(cycle2.urgent).toBe(true);
    expect(submitter.calls[1].prevRoot).toBe(submitter.calls[0].root);

    // Verify Epoch 2 proofs against epochRoot
    const ep2 = anchorStore.epochs.get(2)!;
    const me2 = anchorStore.machineEpochs.find((m) => m.epoch === 2 && m.machineId === REF_001)!;
    const recHash = writerStore.records.find(
      (r) => r.machineId === REF_001 && r.seq === 2,
    )!.recordHash;
    expect(verifyMerkleProof(me2.recordProofs["2"], me2.machineRoot, recHash)).toBe(true);
    const leafHash = computeMachineLeaf({
      machineId: REF_001,
      fromSeq: BigInt(me2.fromSeq),
      toSeq: BigInt(me2.toSeq),
      machineRoot: me2.machineRoot,
      lastRecordHash: me2.lastRecordHash,
    });
    expect(verifyMerkleProof(me2.machineProof, ep2.root, leafHash)).toBe(true);
  });

  it("retries with exponential backoff, alerts team after 3 failures, and flags low ETH balance", async () => {
    const writerStore = createInMemoryWriterStore();
    const anchorStore = createInMemoryAnchorStore(() => writerStore.records);
    const alerts: Array<{ sev: string; msg: string }> = [];

    await appendMemoryRecords(writerStore, [
      {
        machineId: REF_001,
        timestamp: 1000,
        type: ANAMNESIS_EVENT_TYPE.FROZEN,
        sourceRef: computeOffchainSourceRef("fail_1"),
        payload: { reason: "test" },
        summary: "Freeze",
        txHash: null,
        logIndex: null,
        blockNumber: null,
      },
    ]);

    const failingSubmitter = createMockSubmitter({
      failTimes: 5,
      balanceWei: 1_000_000_000_000_000n, // 0.001 ETH (< 0.005 threshold)
    });

    const res = await runAnchorCycle({
      store: anchorStore,
      submitter: failingSubmitter,
      urgent: true,
      maxRetries: 3,
      retryBaseDelayMs: 5,
      onAlert: (sev, msg) => {
        alerts.push({ sev, msg });
      },
    });

    expect(res.status).toBe("failed");
    expect(anchorStore.epochs.get(1)?.status).toBe("Failed");
    expect(alerts.some((a) => a.sev === "warning" && a.msg.includes("ETH balance low"))).toBe(true);
    expect(alerts.some((a) => a.sev === "critical" && a.msg.includes("Failed to anchor"))).toBe(
      true,
    );

    // Append another record while Epoch #1 failed, then recover cleanly into Epoch #1
    await appendMemoryRecords(writerStore, [
      {
        machineId: REF_001,
        timestamp: 1100,
        type: ANAMNESIS_EVENT_TYPE.UNFROZEN,
        sourceRef: computeOffchainSourceRef("unfreeze_after_fail"),
        payload: { by: OP_ADDR },
        summary: "Unfreeze",
        txHash: null,
        logIndex: null,
        blockNumber: null,
      },
    ]);

    const recovered = await runAnchorCycle({
      store: anchorStore,
      submitter: failingSubmitter,
      urgent: false,
      retryBaseDelayMs: 5,
    });
    expect(recovered.status).toBe("anchored");
    expect(recovered.epoch).toBe(1);
    expect(recovered.recordCount).toBe(2);
    expect(anchorStore.epochs.get(1)?.status).toBe("Anchored");
    expect(anchorStore.machineEpochs.filter((m) => m.epoch === 1)).toHaveLength(1);
    expect(anchorStore.machineEpochs[0].toSeq).toBe(2);
  });

  it("detects chain gaps publicly in integrity monitor & rejects default Anvil key on Mainnet", async () => {
    const writerStore = createInMemoryWriterStore();
    const anchorStore = createInMemoryAnchorStore(() => writerStore.records);
    const alerts: string[] = [];

    // Inject broken chain manually (seq 1 and seq 3 with gap at seq 2)
    writerStore.records.push(
      {
        id: `${REF_001}:1`,
        version: 1,
        machineId: REF_001,
        seq: 1,
        prevHash: ZERO_BYTES32,
        recordHash: `0x${"11".repeat(32)}` as Hex,
        timestamp: 1000,
        type: ANAMNESIS_EVENT_TYPE.REGISTERED,
        typeName: "REGISTERED",
        evidence: 1,
        sourceRef: `0x${"aa".repeat(32)}` as Hex,
        payloadHash: `0x${"bb".repeat(32)}` as Hex,
        summary: "Reg",
        txHash: null,
        logIndex: null,
        blockNumber: null,
      },
      {
        id: `${REF_001}:3`,
        version: 1,
        machineId: REF_001,
        seq: 3,
        prevHash: `0x${"11".repeat(32)}` as Hex,
        recordHash: `0x${"33".repeat(32)}` as Hex,
        timestamp: 1010,
        type: ANAMNESIS_EVENT_TYPE.FROZEN,
        typeName: "FROZEN",
        evidence: 1,
        sourceRef: `0x${"cc".repeat(32)}` as Hex,
        payloadHash: `0x${"dd".repeat(32)}` as Hex,
        summary: "Freeze",
        txHash: null,
        logIndex: null,
        blockNumber: null,
      },
    );

    const sweep = await runChainIntegritySweep({
      writerStore,
      anchorStore,
      onGapDetected: (_mid, gapSeq, reason) => {
        alerts.push(`${gapSeq}:${reason}`);
      },
    });

    expect(sweep.brokenMachines).toEqual([REF_001]);
    expect(alerts[0]).toContain("2:Gap at seq 2");

    expect(() =>
      createViemAnchorSubmitter({
        chainId: 4663,
        rpcUrl: "https://rpc.mainnet.chain.robinhood.com",
        contractAddress: "0x1111111111111111111111111111111111111111",
        privateKey: "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
      }),
    ).toThrow(/Forbidden default Anvil key/);
  });

  it("progresses finality ladder honestly from Anchored -> Posted to Ethereum -> Final", async () => {
    const writerStore = createInMemoryWriterStore();
    const anchorStore = createInMemoryAnchorStore(() => writerStore.records);
    const submitter = createMockSubmitter();

    await appendMemoryRecords(writerStore, [
      {
        machineId: REF_001,
        timestamp: 1000,
        type: ANAMNESIS_EVENT_TYPE.REGISTERED,
        sourceRef: computeOffchainSourceRef("fin_1"),
        payload: { a: 1 },
        summary: "Reg",
        txHash: null,
        logIndex: null,
        blockNumber: null,
      },
    ]);
    await runAnchorCycle({ store: anchorStore, submitter, urgent: false });
    expect(anchorStore.epochs.get(1)?.status).toBe("Anchored");

    // Without verified L1 oracle, stays honestly at Anchored
    await advanceEpochFinality({ store: anchorStore, nowSec: 2_000_000_000 });
    expect(anchorStore.epochs.get(1)?.status).toBe("Anchored");

    // With verified L1 confirmation at t=1000, transitions to Posted to Ethereum
    await advanceEpochFinality({
      store: anchorStore,
      nowSec: 2000,
      checkL1BatchPosted: async () => ({ posted: true, postedAt: 1000 }),
    });
    expect(anchorStore.epochs.get(1)?.status).toBe("Posted to Ethereum");

    // Challenge window passes (+ 6 days 8 hours = 547,200s) -> transitions to Final
    await advanceEpochFinality({ store: anchorStore, nowSec: 1000 + 547_200 });
    expect(anchorStore.epochs.get(1)?.status).toBe("Final");
  });
});

describe("Anamnesis REST API (/v1/memory/* — Stage 6)", () => {
  function createMockReadApp(opts?: { nullOperator?: boolean }) {
    const sampleItem: MemoryRecordListItem = {
      seq: 1,
      type: 1,
      typeName: "REGISTERED",
      timestamp: 1763527430,
      summary: "Registered HEPH-REF-001",
      evidence: "enforced",
      finality: "Anchored",
      epoch: 1,
      txHash: `0x${"11".repeat(32)}`,
      anchorTxHash: `0x${"aa".repeat(32)}`,
      recordHash: `0x${"22".repeat(32)}`,
      prevHash: ZERO_BYTES32,
      shredded: false,
    };

    const sampleDetail: MemoryRecordDetail = {
      ...sampleItem,
      version: 1,
      machineId: REF_001,
      sourceRef: `0x${"33".repeat(32)}`,
      payloadHash: `0x${"44".repeat(32)}`,
      canonicalPayload: { tier: "Bronze" },
      rawCanonicalJson: '{"tier":"Bronze"}',
      salt: `0x${"55".repeat(32)}`,
      logIndex: 0,
      blockNumber: 107813900,
    };

    const sampleSummary: MemoryMachineSummary = {
      machineId: REF_001,
      alias: "heph-ref-001",
      label: "HEPH-REF-001",
      operator: OP_ADDR,
      totalRecords: 1,
      firstRecordAt: 1763527430,
      lastAnchorAt: 1763528000,
      lastEpoch: 1,
      lastAnchorTx: `0x${"aa".repeat(32)}`,
      intact: true,
      gapAtSeq: null,
      chainReason: null,
    };

    const sampleEpoch: MemoryEpochDetail = {
      epoch: 1,
      root: `0x${"66".repeat(32)}`,
      prevRoot: ZERO_BYTES32,
      machineCount: 1,
      recordCount: 1,
      urgent: false,
      status: "Anchored",
      finality: "Anchored",
      txHash: `0x${"aa".repeat(32)}`,
      blockNumber: 107814000,
      gasUsed: "64000",
      gasCostUsd: "0.002",
      anchoredAt: 1763528000,
      l1PostedAt: null,
      finalizedAt: null,
      explorerUrl: `https://robinhoodchain.blockscout.com/tx/0x${"aa".repeat(32)}`,
    };

    const sampleProof: MemoryProofBundle = {
      record: sampleDetail,
      prevChain: { prevSeq: null, prevHash: ZERO_BYTES32 },
      recordProof: [],
      machineLeaf: {
        machineId: REF_001,
        fromSeq: 1,
        toSeq: 1,
        machineRoot: sampleDetail.recordHash,
        lastRecordHash: sampleDetail.recordHash,
        leafHash: `0x${"77".repeat(32)}`,
      },
      epochProof: [],
      epoch: {
        epoch: 1,
        root: sampleEpoch.root,
        prevRoot: ZERO_BYTES32,
        machineCount: 1,
        recordCount: 1,
        urgent: false,
        txHash: sampleEpoch.txHash,
        anchoredAt: 1763528000,
        finality: "Anchored",
      },
      contract: { chainId: 4663, address: `0x${"88".repeat(20)}` },
    };

    const mockStore: MemoryReadStore = {
      async resolveMachineIdentifier(idOrAlias) {
        const lower = idOrAlias.toLowerCase();
        if (lower === "heph-ref-001" || lower === REF_001) {
          return {
            machineId: REF_001,
            alias: "heph-ref-001",
            label: "HEPH-REF-001",
            operator: opts?.nullOperator ? null : OP_ADDR,
          };
        }
        return null;
      },
      async listMachineRecords() {
        return { summary: sampleSummary, items: [sampleItem], nextCursor: null };
      },
      async getRecordDetail(_mid, seq) {
        return seq === 1 ? sampleDetail : null;
      },
      async getRecordProof(_mid, seq) {
        return seq === 1 ? sampleProof : null;
      },
      async listMachineProofBundles({ afterSeq }) {
        return {
          items: afterSeq && afterSeq >= 1 ? [] : [sampleProof],
          nextCursor: null,
        };
      },
      async getEpochDetail(ep) {
        return ep === 1 ? sampleEpoch : null;
      },
      async getAllEpochRoots() {
        return [
          {
            epoch: 1,
            root: sampleEpoch.root,
            prevRoot: ZERO_BYTES32,
            anchoredAt: 1763528000,
            txHash: sampleEpoch.txHash,
          },
        ];
      },
      async getStats(): Promise<MemoryGlobalStats> {
        return {
          totalRecords: 1,
          totalEpochs: 1,
          anchoredEpochs: 1,
          trackedMachines: 1,
          lastAnchor: {
            epoch: 1,
            root: sampleEpoch.root,
            txHash: sampleEpoch.txHash,
            anchoredAt: 1763528000,
            finality: "Anchored",
            machineCount: 1,
            recordCount: 1,
            explorerUrl: sampleEpoch.explorerUrl,
          },
          recentEpochs: [sampleEpoch],
          contracts: {
            chainId: 4663,
            anchorAddress: `0x${"88".repeat(20)}`,
            anchorerAddress: `0x${"99".repeat(20)}`,
            explorerBaseUrl: "https://robinhoodchain.blockscout.com",
          },
        };
      },
      async listFleetRecords() {
        return {
          items: [{ ...sampleItem, machineId: REF_001, machineLabel: "HEPH-REF-001" }],
          nextCursor: null,
        };
      },
      async *exportMachineJsonlLines() {
        yield `${JSON.stringify(sampleProof)}\n`;
      },
    };

    const app = new Hono();
    app.route("/v1/memory", createMemoryRoute({ store: mockStore }));
    return app;
  }

  it("serves public stats, epoch, timeline, and proof endpoints without route collisions", async () => {
    const app = createMockReadApp();

    const statsRes = await app.request("/v1/memory/stats");
    expect(statsRes.status).toBe(200);
    const statsJson = await statsRes.json();
    expect(statsJson.data.totalRecords).toBe(1);
    expect(statsJson.data.recentEpochs).toHaveLength(1);

    const epRes = await app.request("/v1/memory/epochs/1");
    expect(epRes.status).toBe(200);
    expect((await epRes.json()).data.epoch).toBe(1);

    const listRes = await app.request("/v1/memory/heph-ref-001");
    expect(listRes.status).toBe(200);
    const listJson = await listRes.json();
    expect(listJson.data.summary.intact).toBe(true);
    expect(listJson.data.items[0].typeName).toBe("REGISTERED");

    const proofRes = await app.request("/v1/memory/heph-ref-001/1/proof");
    expect(proofRes.status).toBe(200);
    const proofJson = await proofRes.json();
    expect(proofJson.data.record.recordHash).toBe(`0x${"22".repeat(32)}`);
    expect(proofJson.data.epoch.root).toBe(`0x${"66".repeat(32)}`);

    const bundlesRes = await app.request("/v1/memory/heph-ref-001/bundles?limit=200");
    expect(bundlesRes.status).toBe(200);
    const bundlesJson = await bundlesRes.json();
    expect(bundlesJson.data.items).toHaveLength(1);
    expect(bundlesJson.data.items[0].record.seq).toBe(1);
    expect((await app.request("/v1/memory/heph-ref-001/bundles?afterSeq=-1")).status).toBe(400);
  });

  it("enforces SIWE operator auth on /export and /fleet endpoints", async () => {
    const app = createMockReadApp();

    // Unauthenticated rejected 401
    expect((await app.request("/v1/memory/heph-ref-001/export")).status).toBe(401);
    expect((await app.request("/v1/memory/fleet")).status).toBe(401);

    // Non-operator wallet rejected 403 on export
    const strangerToken = createSignedSessionToken(
      "0x000000000000000000000000000000000000dead",
      3600,
    );
    const res403 = await app.request("/v1/memory/heph-ref-001/export", {
      headers: { Authorization: `Bearer ${strangerToken}` },
    });
    expect(res403.status).toBe(403);

    // Valid operator receives streaming JSONL export & fleet timeline
    const opToken = createSignedSessionToken(OP_ADDR, 3600);
    const exportRes = await app.request("/v1/memory/heph-ref-001/export", {
      headers: { Authorization: `Bearer ${opToken}` },
    });
    expect(exportRes.status).toBe(200);
    expect(exportRes.headers.get("content-type")).toContain("application/x-ndjson");
    const jsonlText = await exportRes.text();
    const parsedLine = JSON.parse(jsonlText.trim());
    expect(parsedLine.record.seq).toBe(1);

    // Unregistered / null-operator machine fails closed on /export (HTTP 403) even when SIWE-signed
    const nullOperatorApp = createMockReadApp({ nullOperator: true });
    const resNullOp403 = await nullOperatorApp.request("/v1/memory/heph-ref-001/export", {
      headers: { Authorization: `Bearer ${opToken}` },
    });
    expect(resNullOp403.status).toBe(403);

    const fleetRes = await app.request("/v1/memory/fleet", {
      headers: { Authorization: `Bearer ${opToken}` },
    });
    expect(fleetRes.status).toBe(200);
    expect((await fleetRes.json()).data.items).toHaveLength(1);
  });
});
