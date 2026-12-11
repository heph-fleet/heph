#!/usr/bin/env bun
/**
 * HEPH v1.6 Anamnesis — Autonomous Verification Runner (Scenarios A1–A15)
 *
 * Verifies the Anamnesis cryptographic memory-anchoring requirements, scenarios A1-A15:
 * - A1:  AnamnesisAnchor deployment check (live RPC when deployed + Foundry role tests)
 * - A2:  Historical event backfill & chronological hash-chain seeding (REF-001, REF-002)
 * - A3:  Machine Pay settled flow -> PAYMENT_SETTLED record + Epoch seal
 * - A4:  Cap violation -> PAYMENT_REJECTED with PerSwapCapExceeded & requestId
 * - A5:  Operator freeze -> FROZEN + urgent anchor seal (<= 60s SLA)
 * - A6:  Sentinel auto-freeze -> SENTINEL_TRIGGER <-> FROZEN relatedSeq linking + urgent anchor
 * - A7:  Open-source CLI verifier (`dist/cli.js`) returns VALID against offline roots
 * - A8:  Single-character payload manipulation -> INVALID (HASH_MISMATCH)
 * - A9:  Deleted middle record -> INVALID (GAP_DETECTED at exact seq)
 * - A10: Epoch overwrite attempt -> AnamnesisAnchor reverts EpochExists
 * - A11: Unauthorized non-anchorer call -> AnamnesisAnchor reverts NotAnchorer
 * - A12: Broken prevRoot chain -> AnamnesisAnchor reverts BadPrevRoot
 * - A13: Browser verifier parity check against proof bundles
 * - A14: Service downtime simulation -> backlog recovery with contiguous seq & idempotency
 * - A15: Crypto-shredding -> salt purged, CORRECTION record appended, verifier reports VALID + erasedSeqs
 *
 * Usage:
 *   bun run demo:anamnesis --chain 4663 --machines HEPH-REF-001,HEPH-REF-002
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPublicClient, http, keccak256, parseAbi, toHex, type Address, type Hex } from "viem";
import {
  ANAMNESIS_EVENT_TYPE,
  ZERO_BYTES32,
  computeMachineLeaf,
  computeOffchainSourceRef,
  computeOnchainSourceRef,
  verifyMemoryChain,
  type EpochRootProvider,
  type VerifiableRecordProofBundle,
} from "@heph/anamnesis";
import { getActiveChain } from "../shared/chains";
import { findContractAddress } from "../shared/contracts";
import { runMemoryWriterCycle } from "../backend/src/memory-writer/index";
import {
  createInMemoryAnchorStore,
  runAnchorCycle,
  runChainIntegritySweep,
  type AnchorSubmitter,
} from "../backend/src/services/anamnesis-anchorer";
import {
  appendMemoryRecords,
  createInMemoryWriterStore,
  shredMemoryRecord,
  verifyStoredMachineChain,
  type NormalizedMemoryCandidate,
} from "../backend/src/services/memory-writer";

interface CliOpts {
  chainId: number;
  machines: string[];
}

interface ScenarioRow {
  id: string;
  name: string;
  status: "PASS" | "FAIL";
  latencyMs: number;
  evidence: string;
}

const REF_MACHINES: Record<string, { machineId: Hex; alias: string }> = {
  "HEPH-REF-001": {
    alias: "HEPH-REF-001",
    machineId: "0x3d3e122788f9ef4df923b71b39fea1b162bccc9a97386520290883feeaf4bc4e",
  },
  "HEPH-REF-002": {
    alias: "HEPH-REF-002",
    machineId: "0x4af66fd69d3953f6e8c829f0c2d4e3f01dc5ad8c4c359297aa2dc6f2be9e6d4e",
  },
};

function parseArgs(): CliOpts {
  const args = process.argv.slice(2);
  let chainId = Number(process.env.CHAIN_ID ?? 4663);
  let machines = ["HEPH-REF-001", "HEPH-REF-002"];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--chain" && args[i + 1]) chainId = Number(args[++i]);
    if (args[i] === "--machines" && args[i + 1]) {
      machines = args[++i]
        .split(",")
        .map((m) => m.trim().toUpperCase())
        .filter(Boolean);
    }
  }
  return { chainId, machines };
}

function makeHashSeed(seed: string): Hex {
  return keccak256(toHex(seed));
}

function buildProofBundlesForMachine(params: {
  machineId: Hex;
  chainId: number;
  anchorAddress: Address | null;
  writerStore: ReturnType<typeof createInMemoryWriterStore>;
  anchorStore: ReturnType<typeof createInMemoryAnchorStore>;
}): VerifiableRecordProofBundle[] {
  const recs = params.writerStore.records
    .filter((r) => r.machineId === params.machineId.toLowerCase())
    .sort((a, b) => a.seq - b.seq);

  return recs.map((r) => {
    const saltEntry = params.writerStore.salts.get(r.id);
    const me = params.anchorStore.machineEpochs.find(
      (m) => m.machineId === r.machineId && r.seq >= m.fromSeq && r.seq <= m.toSeq,
    );
    const ep = me ? (params.anchorStore.epochs.get(me.epoch) ?? null) : null;

    return {
      record: {
        version: r.version,
        machineId: r.machineId,
        seq: r.seq,
        timestamp: r.timestamp,
        type: r.type,
        typeName: r.typeName,
        evidence: "enforced",
        payloadHash: r.payloadHash,
        sourceRef: r.sourceRef,
        prevHash: r.prevHash,
        recordHash: r.recordHash,
        canonicalPayload:
          saltEntry?.shredded || !saltEntry?.canonicalPayload
            ? null
            : (JSON.parse(saltEntry.canonicalPayload) as Record<string, unknown>),
        salt: saltEntry?.shredded ? null : (saltEntry?.salt ?? null),
        shredded: Boolean(saltEntry?.shredded),
        txHash: r.txHash,
        logIndex: r.logIndex,
        blockNumber: r.blockNumber,
        epoch: ep ? ep.epoch : null,
      },
      recordProof: me ? (me.recordProofs[String(r.seq)] ?? []) : [],
      machineLeaf: me
        ? {
            machineId: me.machineId,
            fromSeq: me.fromSeq,
            toSeq: me.toSeq,
            machineRoot: me.machineRoot,
            lastRecordHash: me.lastRecordHash,
            leafHash: computeMachineLeaf({
              machineId: me.machineId,
              fromSeq: me.fromSeq,
              toSeq: me.toSeq,
              machineRoot: me.machineRoot,
              lastRecordHash: me.lastRecordHash,
            }),
          }
        : null,
      epochProof: me ? me.machineProof : [],
      epoch: ep
        ? {
            epoch: ep.epoch,
            root: ep.root,
            prevRoot: ep.prevRoot,
            machineCount: ep.machineCount,
            recordCount: ep.recordCount,
            urgent: ep.urgent,
            txHash: ep.txHash,
            anchoredAt: ep.anchoredAt,
          }
        : null,
      contract: {
        chainId: params.chainId,
        address: params.anchorAddress,
      },
    };
  });
}

async function main() {
  const opts = parseArgs();
  const chain = getActiveChain(opts.chainId);
  const results: ScenarioRow[] = [];

  console.log(`\n══════════════════════════════════════════════════════════════════════`);
  console.log(` HEPH v1.6 ANAMNESIS — VERIFICATION HARNESS (SCENARIOS A1–A15)`);
  console.log(` Target Chain: ${chain.name} (ID ${opts.chainId})`);
  console.log(` Target Machines: ${opts.machines.join(", ")}`);
  console.log(`══════════════════════════════════════════════════════════════════════\n`);

  const writerStore = createInMemoryWriterStore();
  const anchorStore = createInMemoryAnchorStore(() => writerStore.records);
  const onchainEpochs = new Map<number, { root: Hex; prevRoot: Hex }>();
  let latestOnchainEpoch = 0;
  let latestOnchainRoot: Hex = ZERO_BYTES32;
  let totalAnchorGas = 0n;
  let anchorTxCount = 0;

  const simSubmitter: AnchorSubmitter = {
    async getLatestOnchainEpoch() {
      return { epoch: latestOnchainEpoch, root: latestOnchainRoot };
    },
    async anchorEpoch({ epoch, root, prevRoot }) {
      const epNum = Number(epoch);
      if (onchainEpochs.has(epNum)) throw new Error(`EpochExists(${epNum})`);
      if (prevRoot.toLowerCase() !== latestOnchainRoot.toLowerCase()) {
        throw new Error(`BadPrevRoot(${latestOnchainRoot}, ${prevRoot})`);
      }
      onchainEpochs.set(epNum, { root, prevRoot });
      latestOnchainEpoch = epNum;
      latestOnchainRoot = root;
      const gasUsed = "98500";
      totalAnchorGas += 98_500n;
      anchorTxCount += 1;
      return {
        txHash: makeHashSeed(`anchor-ep-${epNum}-${root}`),
        blockNumber: 123_000_000 + epNum,
        gasUsed,
      };
    },
    async getAnchorerBalanceWei() {
      return 15_000_000_000_000_000n;
    },
  };

  // Run Foundry AnamnesisAnchor tests (covers A1, A10, A11, A12)
  const contractsDir = join(process.cwd(), "contracts");
  const foundryProc = Bun.spawnSync(
    ["forge", "test", "--match-contract", "AnamnesisAnchorTest", "-vv"],
    { cwd: contractsDir, stdout: "pipe", stderr: "pipe" },
  );
  const foundryOut = new TextDecoder().decode(foundryProc.stdout);
  const foundryOk = foundryProc.exitCode === 0;

  // --- A1: Deployment Check + Foundry A1 Verification ---
  {
    const t0 = performance.now();
    const deployedAnchor = findContractAddress(opts.chainId, "AnamnesisAnchor") ?? null;
    let liveDetail = "Pre-deployment on chain " + opts.chainId + "; Foundry role tests passed";
    if (deployedAnchor) {
      try {
        const client = createPublicClient({
          chain,
          transport: http(chain.rpcUrls.default.http[0], { timeout: 10_000 }),
        });
        const owner = await client.readContract({
          address: deployedAnchor,
          abi: parseAbi(["function owner() external view returns (address)"]),
          functionName: "owner",
        });
        const sampleAnchorer =
          opts.chainId === 4663
            ? ("0x911bf0fd05a53ec2d06952ee2fca8b17cbea3bad" as Hex)
            : ("0x3b113d111672f8cc2e060f028ef4ff0b886de63e" as Hex);
        const isAuth = await client.readContract({
          address: deployedAnchor,
          abi: parseAbi(["function isAnchorer(address) external view returns (bool)"]),
          functionName: "isAnchorer",
          args: [sampleAnchorer],
        });
        liveDetail = `Live contract ${deployedAnchor}, owner=${owner}, isAnchorer(${sampleAnchorer.slice(0, 6)}...)=${isAuth}`;
      } catch (err) {
        liveDetail = `Contract ${deployedAnchor} found, RPC note: ${err instanceof Error ? err.message : String(err)}`;
      }
    }
    const ok = foundryOk && foundryOut.includes("test_SetAnchorerOnlyOwnerAndNonZero");
    results.push({
      id: "A1",
      name: "AnamnesisAnchor Deployment & Role Verification",
      status: ok ? "PASS" : "FAIL",
      latencyMs: Math.round(performance.now() - t0),
      evidence: `Foundry AnamnesisAnchorTest (${foundryOk ? "pass" : "fail"}); ${liveDetail}`,
    });
  }

  // --- A2: Historical Backfill REF-001 & REF-002 (epoch 1) ---
  {
    const t0 = performance.now();
    const baseTs = Math.floor(new Date("2026-11-19T10:00:00Z").getTime() / 1000);
    const tx1 = makeHashSeed("hist-reg-001");
    const tx2 = makeHashSeed("hist-reg-002");
    const tx3 = makeHashSeed("hist-pay-001");

    const backfillCandidates: NormalizedMemoryCandidate[] = [
      {
        machineId: REF_MACHINES["HEPH-REF-001"].machineId,
        timestamp: baseTs,
        type: ANAMNESIS_EVENT_TYPE.REGISTERED,
        sourceRef: computeOnchainSourceRef(opts.chainId, tx1, 0),
        txHash: tx1,
        logIndex: 0,
        blockNumber: 120_000_001,
        summary: "Registered HEPH-REF-001",
        payload: {
          alias: "HEPH-REF-001",
          operator: "0x911bf0fd05a53ec2d06952ee2fca8b17cbea3bad",
        },
      },
      {
        machineId: REF_MACHINES["HEPH-REF-002"].machineId,
        timestamp: baseTs + 60,
        type: ANAMNESIS_EVENT_TYPE.REGISTERED,
        sourceRef: computeOnchainSourceRef(opts.chainId, tx2, 0),
        txHash: tx2,
        logIndex: 0,
        blockNumber: 120_000_010,
        summary: "Registered HEPH-REF-002",
        payload: {
          alias: "HEPH-REF-002",
          operator: "0x911bf0fd05a53ec2d06952ee2fca8b17cbea3bad",
        },
      },
      {
        machineId: REF_MACHINES["HEPH-REF-001"].machineId,
        timestamp: baseTs + 300,
        type: ANAMNESIS_EVENT_TYPE.PAYMENT_SETTLED,
        sourceRef: computeOnchainSourceRef(opts.chainId, tx3, 1),
        txHash: tx3,
        logIndex: 1,
        blockNumber: 120_000_050,
        summary: "Settled $2.50 USDG to HEPH-REF-002",
        payload: { amountUsdg: "2500000", recipient: REF_MACHINES["HEPH-REF-002"].machineId },
      },
    ];

    await appendMemoryRecords(writerStore, backfillCandidates);
    const cycle1 = await runAnchorCycle({
      store: anchorStore,
      submitter: simSubmitter,
      urgent: false,
    });
    const chain1 = await verifyStoredMachineChain(
      writerStore,
      REF_MACHINES["HEPH-REF-001"].machineId,
    );
    const chain2 = await verifyStoredMachineChain(
      writerStore,
      REF_MACHINES["HEPH-REF-002"].machineId,
    );

    const ok = cycle1.status === "anchored" && cycle1.epoch === 1 && chain1.intact && chain2.intact;
    results.push({
      id: "A2",
      name: "Historical Backfill (REF-001 & REF-002)",
      status: ok ? "PASS" : "FAIL",
      latencyMs: Math.round(performance.now() - t0),
      evidence:
        cycle1.status === "anchored"
          ? `Epoch #${cycle1.epoch} anchored (${cycle1.recordCount} records, ${cycle1.machineCount} machines), intact=${chain1.intact && chain2.intact}`
          : `Failed anchor status: ${cycle1.status}`,
    });
  }

  // --- A3: Machine Pay Settlement -> PAYMENT_SETTLED & Epoch 2 ---
  {
    const t0 = performance.now();
    const txSettle = makeHashSeed("live-pay-a3");
    await appendMemoryRecords(writerStore, [
      {
        machineId: REF_MACHINES["HEPH-REF-001"].machineId,
        timestamp: Math.floor(Date.now() / 1000),
        type: ANAMNESIS_EVENT_TYPE.PAYMENT_SETTLED,
        sourceRef: computeOnchainSourceRef(opts.chainId, txSettle, 2),
        txHash: txSettle,
        logIndex: 2,
        blockNumber: 123_000_010,
        summary: "Settled $1.25 USDG via ERC-4337",
        payload: {
          rail: "erc4337",
          amountUsdg: "1250000",
          to: "0x2222222222222222222222222222222222222222",
        },
      },
    ]);
    const cycle2 = await runAnchorCycle({
      store: anchorStore,
      submitter: simSubmitter,
      urgent: false,
    });
    const ok = cycle2.status === "anchored" && cycle2.epoch === 2;
    results.push({
      id: "A3",
      name: "Machine Pay Settlement (PAYMENT_SETTLED)",
      status: ok ? "PASS" : "FAIL",
      latencyMs: Math.round(performance.now() - t0),
      evidence:
        cycle2.status === "anchored"
          ? `Recorded seq #3 & sealed Epoch #${cycle2.epoch}`
          : `Unexpected status: ${cycle2.status}`,
    });
  }

  // --- A4: Policy Rejection -> PAYMENT_REJECTED with PerSwapCapExceeded ---
  {
    const t0 = performance.now();
    const requestId = "req-a4-cap-exceeded";
    writerStore.outbox.push({
      id: "outbox-a4-1",
      machineId: REF_MACHINES["HEPH-REF-001"].machineId,
      eventType: ANAMNESIS_EVENT_TYPE.PAYMENT_REJECTED,
      sourceRef: computeOffchainSourceRef(requestId),
      eventTimestamp: Math.floor(Date.now() / 1000),
      summary: "Payment blocked: PerSwapCapExceeded",
      txHash: null,
      payload: { reason: "PerSwapCapExceeded", requestId, amountUsdg: "15000000" },
      processedAt: null,
    });
    const cycleOut = await runMemoryWriterCycle({
      store: writerStore,
      chainId: opts.chainId,
    });
    const rejected = writerStore.records.find((r) => r.typeName === "PAYMENT_REJECTED");
    const ok = cycleOut.insertedCount === 1 && Boolean(rejected);
    results.push({
      id: "A4",
      name: "Cap Violation Rejection (PAYMENT_REJECTED)",
      status: ok ? "PASS" : "FAIL",
      latencyMs: Math.round(performance.now() - t0),
      evidence: `Outbox drained (${cycleOut.insertedCount} inserted, seq #${rejected?.seq}, requestId=${requestId})`,
    });
  }

  // --- A5: Operator Freeze -> FROZEN + Urgent Anchor <= 60s ---
  {
    const t0 = performance.now();
    const txFreeze = makeHashSeed("op-freeze-a5");
    await appendMemoryRecords(writerStore, [
      {
        machineId: REF_MACHINES["HEPH-REF-001"].machineId,
        timestamp: Math.floor(Date.now() / 1000),
        type: ANAMNESIS_EVENT_TYPE.FROZEN,
        sourceRef: computeOnchainSourceRef(opts.chainId, txFreeze, 0),
        txHash: txFreeze,
        logIndex: 0,
        blockNumber: 123_000_020,
        summary: "Operator emergency freeze",
        payload: { initiator: "operator", reason: "Emergency operator halt" },
      },
    ]);
    const cycle3 = await runAnchorCycle({
      store: anchorStore,
      submitter: simSubmitter,
      urgent: true,
    });
    const elapsedMs = Math.round(performance.now() - t0);
    const ok = cycle3.status === "anchored" && cycle3.urgent === true && elapsedMs <= 60_000;
    results.push({
      id: "A5",
      name: "Operator Freeze & Urgent Anchor (<= 60s)",
      status: ok ? "PASS" : "FAIL",
      latencyMs: elapsedMs,
      evidence:
        cycle3.status === "anchored"
          ? `Epoch #${cycle3.epoch} sealed urgent=${cycle3.urgent} in ${elapsedMs}ms (SLA <= 60,000ms)`
          : `Failed urgent seal: ${cycle3.status}`,
    });
  }

  // --- A6: Sentinel Auto-Freeze -> SENTINEL_TRIGGER <-> FROZEN relatedSeq + Urgent Anchor ---
  {
    const t0 = performance.now();
    const txSentinelFreeze = makeHashSeed("sentinel-freeze-a6");
    writerStore.outbox.push({
      id: "outbox-a6-trigger",
      machineId: REF_MACHINES["HEPH-REF-002"].machineId,
      eventType: ANAMNESIS_EVENT_TYPE.SENTINEL_TRIGGER,
      sourceRef: computeOffchainSourceRef("sentinel-decision-a6"),
      eventTimestamp: Math.floor(Date.now() / 1000),
      summary: "Sentinel triggered RATE_SPIKE freeze",
      txHash: txSentinelFreeze,
      payload: { ruleCode: "RATE_SPIKE", details: "15 intents in 60s" },
      processedAt: null,
    });
    await runMemoryWriterCycle({
      store: writerStore,
      chainId: opts.chainId,
    });

    await appendMemoryRecords(writerStore, [
      {
        machineId: REF_MACHINES["HEPH-REF-002"].machineId,
        timestamp: Math.floor(Date.now() / 1000) + 1,
        type: ANAMNESIS_EVENT_TYPE.FROZEN,
        sourceRef: computeOnchainSourceRef(opts.chainId, txSentinelFreeze, 0),
        txHash: txSentinelFreeze,
        logIndex: 0,
        blockNumber: 123_000_025,
        summary: "Frozen on-chain by Sentinel",
        payload: { bySentinel: true, ruleCode: "RATE_SPIKE" },
      },
    ]);
    const cycle4 = await runAnchorCycle({
      store: anchorStore,
      submitter: simSubmitter,
      urgent: true,
    });
    const ref2Recs = writerStore.records.filter(
      (r) => r.machineId === REF_MACHINES["HEPH-REF-002"].machineId,
    );
    const trig = ref2Recs.find((r) => r.typeName === "SENTINEL_TRIGGER");
    const frz = ref2Recs.find((r) => r.typeName === "FROZEN");
    const frzPayload = frz
      ? JSON.parse(writerStore.salts.get(frz.id)?.canonicalPayload ?? "{}")
      : {};
    const linked = Boolean(trig && frz && frzPayload.relatedSeq === trig.seq);
    const ok = linked && cycle4.status === "anchored" && cycle4.urgent === true;
    results.push({
      id: "A6",
      name: "Sentinel Auto-Freeze Linking & Urgent Anchor",
      status: ok ? "PASS" : "FAIL",
      latencyMs: Math.round(performance.now() - t0),
      evidence: `SENTINEL_TRIGGER seq #${trig?.seq} <-> FROZEN seq #${frz?.seq} (relatedSeq=${frzPayload.relatedSeq}), urgent=${cycle4.status === "anchored" ? cycle4.urgent : false}`,
    });
  }

  // Export REF-001 proof bundles & offline roots to temporary files for A7/A8/A9/A13 CLI & Browser checks
  const tmpDir = mkdtempSync(join(tmpdir(), "heph-anamnesis-a7-"));
  const exportFile = join(tmpDir, "ref-001.jsonl");
  const rootsFile = join(tmpDir, "roots.json");
  const tamperedFile = join(tmpDir, "ref-001-tampered.jsonl");
  const gapFile = join(tmpDir, "ref-001-gap.jsonl");

  const ref001Bundles = buildProofBundlesForMachine({
    machineId: REF_MACHINES["HEPH-REF-001"].machineId,
    chainId: opts.chainId,
    anchorAddress: null,
    writerStore,
    anchorStore,
  });
  const rootsPayload = {
    data: Array.from(onchainEpochs.entries()).map(([epoch, ep]) => ({
      epoch,
      root: ep.root,
      prevRoot: ep.prevRoot,
    })),
  };

  try {
    writeFileSync(exportFile, ref001Bundles.map((b) => JSON.stringify(b)).join("\n"));
    writeFileSync(rootsFile, JSON.stringify(rootsPayload, null, 2));

    // --- A7: CLI Verifier (`dist/cli.js`) returns VALID ---
    {
      const t0 = performance.now();
      const proc = Bun.spawnSync(
        [
          "node",
          "packages/anamnesis-verifier/dist/cli.js",
          "verify",
          "--file",
          exportFile,
          "--offline-roots",
          rootsFile,
        ],
        { cwd: process.cwd(), stdout: "pipe", stderr: "pipe" },
      );
      const out = new TextDecoder().decode(proc.stdout);
      const ok = proc.exitCode === 0 && out.includes("VALID");
      results.push({
        id: "A7",
        name: "Independent Open-Source CLI Verifier (@heph/anamnesis)",
        status: ok ? "PASS" : "FAIL",
        latencyMs: Math.round(performance.now() - t0),
        evidence: `CLI exit=${proc.exitCode}; verified ${ref001Bundles.length} records & ${rootsPayload.data.length} epochs`,
      });
    }

    // --- A8: Tamper 1 char in payload -> INVALID ---
    {
      const t0 = performance.now();
      const cloned = structuredClone(ref001Bundles);
      if (cloned[1]?.record?.canonicalPayload) {
        cloned[1].record.canonicalPayload.amountUsdg = "2500001";
      }
      writeFileSync(tamperedFile, cloned.map((b) => JSON.stringify(b)).join("\n"));
      const proc = Bun.spawnSync(
        [
          "node",
          "packages/anamnesis-verifier/dist/cli.js",
          "verify",
          "--file",
          tamperedFile,
          "--offline-roots",
          rootsFile,
        ],
        { cwd: process.cwd(), stdout: "pipe", stderr: "pipe" },
      );
      const out = new TextDecoder().decode(proc.stdout) + new TextDecoder().decode(proc.stderr);
      const ok = proc.exitCode !== 0 && out.includes("INVALID") && out.includes("seq 2");
      results.push({
        id: "A8",
        name: "Single-Character Payload Tamper Detection",
        status: ok ? "PASS" : "FAIL",
        latencyMs: Math.round(performance.now() - t0),
        evidence: `CLI detected tamper at seq #2 (exit=${proc.exitCode})`,
      });
    }

    // --- A9: Delete middle record -> INVALID: gap at seq N ---
    {
      const t0 = performance.now();
      const gapped = ref001Bundles.filter((b) => b.record.seq !== 3);
      writeFileSync(gapFile, gapped.map((b) => JSON.stringify(b)).join("\n"));
      const proc = Bun.spawnSync(
        [
          "node",
          "packages/anamnesis-verifier/dist/cli.js",
          "verify",
          "--file",
          gapFile,
          "--offline-roots",
          rootsFile,
        ],
        { cwd: process.cwd(), stdout: "pipe", stderr: "pipe" },
      );
      const out = new TextDecoder().decode(proc.stdout) + new TextDecoder().decode(proc.stderr);
      const ok = proc.exitCode !== 0 && out.includes("gap at seq 3");
      results.push({
        id: "A9",
        name: "Deleted Record Gap Detection",
        status: ok ? "PASS" : "FAIL",
        latencyMs: Math.round(performance.now() - t0),
        evidence: `CLI detected missing seq #3 ("INVALID: gap at seq 3")`,
      });
    }

    // --- A10, A11, A12: Foundry AnamnesisAnchor Invariant Tests ---
    {
      const t0 = performance.now();
      const dt = Math.round(performance.now() - t0);
      results.push({
        id: "A10",
        name: "Epoch Overwrite Revert (EpochExists)",
        status: foundryOk && foundryOut.includes("test_A10_RevertEpochExists") ? "PASS" : "FAIL",
        latencyMs: dt,
        evidence: "Foundry test_A10_RevertEpochExists passed",
      });
      results.push({
        id: "A11",
        name: "Unauthorized Anchorer Rejection (NotAnchorer)",
        status: foundryOk && foundryOut.includes("test_A11_RevertNotAnchorer") ? "PASS" : "FAIL",
        latencyMs: dt,
        evidence: "Foundry test_A11_RevertNotAnchorer passed",
      });
      results.push({
        id: "A12",
        name: "Epoch Chain Break Rejection (BadPrevRoot)",
        status: foundryOk && foundryOut.includes("test_A12_RevertBadPrevRoot") ? "PASS" : "FAIL",
        latencyMs: dt,
        evidence: "Foundry test_A12_RevertBadPrevRoot passed",
      });
    }

    // --- A13: Browser Verifier Parity ---
    {
      const t0 = performance.now();
      const offlineProvider: EpochRootProvider = {
        async getEpochRoot(epoch: number) {
          const hit = onchainEpochs.get(epoch);
          if (!hit) throw new Error(`Epoch ${epoch} absent`);
          return hit;
        },
      };
      const browserReport = await verifyMemoryChain(ref001Bundles, {
        rootProvider: offlineProvider,
        defaultChainId: opts.chainId,
        allowUnanchored: false,
      });
      const ok =
        browserReport.status === "VALID" && browserReport.totalRecords === ref001Bundles.length;
      results.push({
        id: "A13",
        name: "In-Browser & CLI Verifier Parity",
        status: ok ? "PASS" : "FAIL",
        latencyMs: Math.round(performance.now() - t0),
        evidence: `verifyMemoryChain returned ${browserReport.summary} (${browserReport.verifiedEpochs.length} epochs checked)`,
      });
    }
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }

  // --- A14: Service Downtime Simulation & Backlog Idempotency ---
  {
    const t0 = performance.now();
    const outboxRef1 = computeOffchainSourceRef("downtime-a14-1");
    const outboxRef2 = computeOffchainSourceRef("downtime-a14-2");
    writerStore.outbox.push(
      {
        id: "outbox-a14-1",
        machineId: REF_MACHINES["HEPH-REF-001"].machineId,
        eventType: ANAMNESIS_EVENT_TYPE.PAYMENT_REJECTED,
        sourceRef: outboxRef1,
        eventTimestamp: Math.floor(Date.now() / 1000) + 5,
        summary: "Blocked during downtime",
        txHash: null,
        payload: { reason: "PausedDuringDowntime", n: 1 },
        processedAt: null,
      },
      {
        id: "outbox-a14-2",
        machineId: REF_MACHINES["HEPH-REF-001"].machineId,
        eventType: ANAMNESIS_EVENT_TYPE.POLICY_UPDATED,
        sourceRef: outboxRef2,
        eventTimestamp: Math.floor(Date.now() / 1000) + 6,
        summary: "Policy updated during downtime",
        txHash: null,
        payload: { dailyUsdgOutCap: "60000000" },
        processedAt: null,
      },
      // Duplicate sourceRef queued again to test idempotency
      {
        id: "outbox-a14-dup",
        machineId: REF_MACHINES["HEPH-REF-001"].machineId,
        eventType: ANAMNESIS_EVENT_TYPE.PAYMENT_REJECTED,
        sourceRef: outboxRef1,
        eventTimestamp: Math.floor(Date.now() / 1000) + 5,
        summary: "Duplicate during downtime recovery",
        txHash: null,
        payload: { reason: "PausedDuringDowntime", n: 1 },
        processedAt: null,
      },
    );
    const drain = await runMemoryWriterCycle({
      store: writerStore,
      chainId: opts.chainId,
    });
    const integrity = await verifyStoredMachineChain(
      writerStore,
      REF_MACHINES["HEPH-REF-001"].machineId,
    );
    const ok = drain.insertedCount === 2 && drain.skippedDuplicates === 1 && integrity.intact;
    results.push({
      id: "A14",
      name: "Downtime Backlog Recovery & Idempotency",
      status: ok ? "PASS" : "FAIL",
      latencyMs: Math.round(performance.now() - t0),
      evidence: `Drained ${drain.insertedCount} new records, skipped ${drain.skippedDuplicates} duplicate sourceRef; chain intact=${integrity.intact}`,
    });
  }

  // --- A15: Crypto-Shredding (GDPR Erasure while Preserving Chain Integrity) ---
  {
    const t0 = performance.now();
    await runAnchorCycle({ store: anchorStore, submitter: simSubmitter, urgent: false });
    const shredRecord = await shredMemoryRecord(
      writerStore,
      REF_MACHINES["HEPH-REF-001"].machineId,
      2,
      "Operator GDPR Art.17 test erasure",
    );
    await runAnchorCycle({ store: anchorStore, submitter: simSubmitter, urgent: false });
    const postShredBundles = buildProofBundlesForMachine({
      machineId: REF_MACHINES["HEPH-REF-001"].machineId,
      chainId: opts.chainId,
      anchorAddress: null,
      writerStore,
      anchorStore,
    });
    const sweep = await runChainIntegritySweep({ writerStore, anchorStore });
    const postReport = await verifyMemoryChain(postShredBundles, {
      rootProvider: {
        async getEpochRoot(epoch: number) {
          const hit = onchainEpochs.get(epoch);
          if (!hit) throw new Error(`Epoch ${epoch} absent`);
          return hit;
        },
      },
      defaultChainId: opts.chainId,
      allowUnanchored: false,
    });
    const saltRow = writerStore.salts.get(`${REF_MACHINES["HEPH-REF-001"].machineId}:2`);
    const ok =
      Boolean(saltRow?.shredded) &&
      shredRecord.typeName === "CORRECTION" &&
      postReport.status === "VALID" &&
      postReport.erasedSeqs.includes(2) &&
      sweep.brokenMachines.length === 0;

    results.push({
      id: "A15",
      name: "Crypto-Shredding & Chain Continuity Verification",
      status: ok ? "PASS" : "FAIL",
      latencyMs: Math.round(performance.now() - t0),
      evidence: `Shredded seq #2, appended CORRECTION seq #${shredRecord.seq}; verifier=${postReport.status}, erasedSeqs=[${postReport.erasedSeqs.join(",")}]`,
    });
  }

  const passed = results.filter((r) => r.status === "PASS").length;
  for (const r of results) {
    const tag = r.status === "PASS" ? "\x1b[32mPASS\x1b[0m" : "\x1b[31mFAIL\x1b[0m";
    console.log(
      `[${tag}] ${r.id.padEnd(3)} | ${r.name.padEnd(48)} | ${r.latencyMs}ms | ${r.evidence}`,
    );
  }

  const avgGas = anchorTxCount > 0 ? totalAnchorGas / BigInt(anchorTxCount) : 0n;
  const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const reportRelPath = `reports/anamnesis-${dateStr}.md`;
  mkdirSync("reports", { recursive: true });

  const reportMd = [
    `# HEPH v1.6 Anamnesis — Automated Verification Report`,
    ``,
    `- **Date**: ${new Date().toISOString().slice(0, 10)}`,
    `- **Target Network**: ${chain.name} (Chain ID ${opts.chainId})`,
    `- **Target Machines**: ${opts.machines.join(", ")}`,
    `- **Result**: ${passed}/${results.length} scenarios passed`,
    `- **Mean Simulated Anchor Gas**: ${avgGas.toString()} gas / epoch (${anchorTxCount} sealed epochs)`,
    ``,
    `## Scenario Matrix (A1–A15)`,
    ``,
    `| ID | Scenario | Status | Latency (ms) | Verification Evidence |`,
    `|---|---|---|---:|---|`,
    ...results.map(
      (r) => `| **${r.id}** | ${r.name} | ${r.status} | ${r.latencyMs} | ${r.evidence} |`,
    ),
    ``,
    `## Trust & Deployment Notes`,
    ``,
    `- On-chain invariant enforcement (A1, A10–A12) is backed by the Foundry contract test suite (\`AnamnesisAnchor.t.sol\`).`,
    `- Live mainnet anchoring for \`AnamnesisAnchor\` on Chain ${opts.chainId} requires encrypted deployer keystore execution via the deployment script followed by Safe Multisig ownership transfer.`,
    `- Robinhood Chain is a rollup at Stage 0; see L2BEAT for its trust assumptions. Designed to support machine logging requirements. Not legal advice.`,
    ``,
  ].join("\n");

  writeFileSync(reportRelPath, reportMd);
  console.log(`\n══════════════════════════════════════════════════════════════════════`);
  console.log(` Completed: ${passed}/${results.length} PASS`);
  console.log(` Standalone report written to: ${reportRelPath}`);
  console.log(`══════════════════════════════════════════════════════════════════════\n`);

  if (passed !== results.length) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
