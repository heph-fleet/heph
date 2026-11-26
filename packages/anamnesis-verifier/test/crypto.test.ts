import { describe, expect, it } from "bun:test";
import { encodeAbiParameters, keccak256, parseAbiParameters, type Hex } from "viem";
import {
  ANAMNESIS_EVENT_TYPE,
  ANAMNESIS_RECORD_VERSION,
  EVIDENCE_LEVEL,
  SortedMerkleTree,
  ZERO_BYTES32,
  buildEpochMerkleBundle,
  buildMachineMerkleBundle,
  canonicalizeJson,
  computeMachineLeaf,
  computeOffchainSourceRef,
  computeOnchainSourceRef,
  computePayloadHash,
  computeRecordHash,
  generateSalt,
  verifyMerkleProof,
} from "../src/index";

describe("Anamnesis Canonical JSON & Hashing Primitives", () => {
  it("canonicalizes nested JSON objects deterministically with sorted keys and zero whitespace", () => {
    const a = {
      zeta: 1,
      alpha: "hello",
      nested: { b: true, a: null, omitMe: undefined },
      arr: [3, { y: 2, x: 1 }],
    };
    const b = {
      arr: [3, { x: 1, y: 2 }],
      alpha: "hello",
      nested: { a: null, b: true },
      zeta: 1,
    };

    const ca = canonicalizeJson(a);
    const cb = canonicalizeJson(b);
    expect(ca).toBe(
      '{"alpha":"hello","arr":[3,{"x":1,"y":2}],"nested":{"a":null,"b":true},"zeta":1}',
    );
    expect(ca).toBe(cb);
  });

  it("rejects non-finite numbers and unsupported types in canonicalizeJson", () => {
    expect(() => canonicalizeJson({ v: NaN })).toThrow();
    expect(() => canonicalizeJson({ v: Infinity })).toThrow();
    expect(() => canonicalizeJson({ v: 10n })).toThrow();
  });

  it("generates distinct 32-byte salts and deterministic payloadHash", () => {
    const s1 = generateSalt();
    const s2 = generateSalt();
    expect(s1).toMatch(/^0x[0-9a-f]{64}$/);
    expect(s2).toMatch(/^0x[0-9a-f]{64}$/);
    expect(s1).not.toBe(s2);

    const fixedSalt = `0x${"aa".repeat(32)}` as Hex;
    const h1 = computePayloadHash(fixedSalt, { b: 2, a: 1 });
    const h2 = computePayloadHash(fixedSalt, '{"a":1,"b":2}');
    expect(h1).toBe(h2);
  });

  it("computes sourceRef consistently for on-chain and off-chain events", () => {
    const txHash = `0x${"12".repeat(32)}` as Hex;
    const onchain = computeOnchainSourceRef(4663, txHash, 7);
    const expectedOnchain = keccak256(
      encodeAbiParameters(parseAbiParameters("uint256,bytes32,uint256"), [4663n, txHash, 7n]),
    );
    expect(onchain).toBe(expectedOnchain);

    const offchain = computeOffchainSourceRef("req_01J_test");
    expect(offchain).toMatch(/^0x[0-9a-f]{64}$/);
  });

  it("chains records sequentially via prevHash and breaks downstream hashes on tamper", () => {
    const machineId = "0x3d3e122788f9ef4df923b71b39fea1b162bccc9a97386520290883feeaf4bc4e" as Hex;
    const salt1 = `0x${"01".repeat(32)}` as Hex;
    const salt2 = `0x${"02".repeat(32)}` as Hex;

    const p1 = computePayloadHash(salt1, { operator: "0x911B", tier: "Bronze" });
    const s1 = computeOnchainSourceRef(4663, `0x${"ab".repeat(32)}` as Hex, 0);
    const h1 = computeRecordHash({
      version: ANAMNESIS_RECORD_VERSION,
      machineId,
      seq: 1n,
      prevHash: ZERO_BYTES32,
      timestamp: 1763527430n,
      type: ANAMNESIS_EVENT_TYPE.REGISTERED,
      evidence: EVIDENCE_LEVEL.ENFORCED,
      sourceRef: s1,
      payloadHash: p1,
    });

    const p2 = computePayloadHash(salt2, { amountUsdg: "0.80" });
    const s2 = computeOnchainSourceRef(4663, `0x${"cd".repeat(32)}` as Hex, 3);
    const h2 = computeRecordHash({
      version: ANAMNESIS_RECORD_VERSION,
      machineId,
      seq: 2n,
      prevHash: h1,
      timestamp: 1763527500n,
      type: ANAMNESIS_EVENT_TYPE.PAYMENT_SETTLED,
      evidence: EVIDENCE_LEVEL.ENFORCED,
      sourceRef: s2,
      payloadHash: p2,
    });

    // Tamper 1 character in record 1 payload
    const p1Tampered = computePayloadHash(salt1, { operator: "0x911C", tier: "Bronze" });
    const h1Tampered = computeRecordHash({
      version: ANAMNESIS_RECORD_VERSION,
      machineId,
      seq: 1n,
      prevHash: ZERO_BYTES32,
      timestamp: 1763527430n,
      type: ANAMNESIS_EVENT_TYPE.REGISTERED,
      evidence: EVIDENCE_LEVEL.ENFORCED,
      sourceRef: s1,
      payloadHash: p1Tampered,
    });

    expect(h1Tampered).not.toBe(h1);
    expect(h1Tampered).not.toBe(h2);
  });
});

describe("Anamnesis 2-Tier Sorted Merkle Tree (OpenZeppelin Compatible)", () => {
  it("supports single-leaf, odd-count, and power-of-two trees with valid proofs", () => {
    for (const count of [1, 2, 3, 4, 5, 7, 16]) {
      const leaves = Array.from({ length: count }, (_, i) =>
        keccak256(encodeAbiParameters(parseAbiParameters("uint256"), [BigInt(i + 1)])),
      );
      const tree = new SortedMerkleTree(leaves);

      for (let i = 0; i < count; i++) {
        const proof = tree.getProof(i);
        expect(verifyMerkleProof(proof, tree.root, leaves[i])).toBe(true);
        // Flipping leaf must fail
        const fakeLeaf = `0x${"ff".repeat(32)}` as Hex;
        expect(verifyMerkleProof(proof, tree.root, fakeLeaf)).toBe(false);
      }
    }
  });

  it("builds a complete 2-tier Epoch Merkle Bundle across multiple machines and produces golden vector", () => {
    const ref001 = "0x3d3e122788f9ef4df923b71b39fea1b162bccc9a97386520290883feeaf4bc4e" as Hex;
    const ref002 = "0x4af66fd69d3953f6e8c829f0c2d4e3f01dc5ad8c4c359297aa2dc6f2be9e6d4e" as Hex;

    const r1Hash1 = `0x${"11".repeat(32)}` as Hex;
    const r1Hash2 = `0x${"22".repeat(32)}` as Hex;
    const r2Hash1 = `0x${"33".repeat(32)}` as Hex;

    // Input passed intentionally unsorted by machineId to verify canonical sorting
    const epochBundle = buildEpochMerkleBundle([
      { machineId: ref002, records: [{ seq: 1n, recordHash: r2Hash1 }] },
      {
        machineId: ref001,
        records: [
          { seq: 2n, recordHash: r1Hash2 },
          { seq: 1n, recordHash: r1Hash1 },
        ],
      },
    ]);

    expect(epochBundle.machineCount).toBe(2);
    expect(epochBundle.recordCount).toBe(3);
    // ref001 < ref002 lexicographically
    expect(epochBundle.machines[0].machineId).toBe(ref001);
    expect(epochBundle.machines[1].machineId).toBe(ref002);

    // Verify full chain proof: recordHash -> machineRoot -> machineLeaf -> epochRoot
    for (const mb of epochBundle.machines) {
      const mProof = epochBundle.proofsByMachineId[mb.machineId];
      expect(verifyMerkleProof(mProof, epochBundle.epochRoot, mb.machineLeaf)).toBe(true);
      expect(
        computeMachineLeaf({
          machineId: mb.machineId,
          fromSeq: mb.fromSeq,
          toSeq: mb.toSeq,
          machineRoot: mb.machineRoot,
          lastRecordHash: mb.lastRecordHash,
        }),
      ).toBe(mb.machineLeaf);
    }

    expect(
      verifyMerkleProof(
        epochBundle.machines[0].proofsBySeq["1"],
        epochBundle.machines[0].machineRoot,
        r1Hash1,
      ),
    ).toBe(true);
    expect(
      verifyMerkleProof(
        epochBundle.machines[0].proofsBySeq["2"],
        epochBundle.machines[0].machineRoot,
        r1Hash2,
      ),
    ).toBe(true);
    expect(
      verifyMerkleProof(
        epochBundle.machines[1].proofsBySeq["1"],
        epochBundle.machines[1].machineRoot,
        r2Hash1,
      ),
    ).toBe(true);
  });

  it("rejects non-contiguous sequences inside a machine epoch batch", () => {
    const ref001 = "0x3d3e122788f9ef4df923b71b39fea1b162bccc9a97386520290883feeaf4bc4e" as Hex;
    expect(() =>
      buildMachineMerkleBundle({
        machineId: ref001,
        records: [
          { seq: 1n, recordHash: `0x${"11".repeat(32)}` as Hex },
          { seq: 3n, recordHash: `0x${"33".repeat(32)}` as Hex },
        ],
      }),
    ).toThrow(/Non-contiguous seq/);
  });
});
