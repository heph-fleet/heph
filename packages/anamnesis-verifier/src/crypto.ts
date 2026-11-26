import {
  concat,
  encodeAbiParameters,
  isHex,
  keccak256,
  parseAbiParameters,
  toBytes,
  type Hex,
} from "viem";
import type {
  AnamnesisRecordFields,
  EpochMerkleBundle,
  MachineMerkleBundle,
  MachineMerkleInput,
} from "./types";

const ONCHAIN_SOURCE_REF_PARAMS = parseAbiParameters(
  "uint256 chainId, bytes32 txHash, uint256 logIndex",
);
const RECORD_HASH_PARAMS = parseAbiParameters(
  "uint8 version, bytes32 machineId, uint64 seq, bytes32 prevHash, uint64 timestamp, uint16 eventType, uint8 evidence, bytes32 sourceRef, bytes32 payloadHash",
);
const MACHINE_LEAF_PARAMS = parseAbiParameters(
  "bytes32 machineId, uint64 fromSeq, uint64 toSeq, bytes32 machineRoot, bytes32 lastRecordHash",
);

export const ZERO_BYTES32: Hex = `0x${"00".repeat(32)}`;

function assertBytes32(value: string, label: string): Hex {
  if (!isHex(value) || value.length !== 66) {
    throw new Error(`[Anamnesis] ${label} must be a 32-byte hex string (received: ${value})`);
  }
  return value.toLowerCase() as Hex;
}

/**
 * Normalizes a JavaScript value into RFC 8785 deterministic Canonical JSON:
 * - Object keys sorted lexicographically by UTF-16 code units
 * - Keys with `undefined` values omitted (matching standard JSON serialization)
 * - No extra whitespace
 * - Rejects non-finite numbers (NaN, Infinity) and unsupported types (bigint, function, symbol)
 */
export function canonicalizeJson(value: unknown): string {
  if (value === null) return "null";

  const t = typeof value;
  if (t === "boolean") return value ? "true" : "false";
  if (t === "number") {
    if (!Number.isFinite(value)) {
      throw new Error(
        `[Anamnesis] Canonical JSON cannot encode non-finite number: ${String(value)}`,
      );
    }
    return Object.is(value, -0) ? "0" : JSON.stringify(value);
  }
  if (t === "string") return JSON.stringify(value);
  if (t !== "object") {
    throw new Error(`[Anamnesis] Canonical JSON cannot encode unsupported type: ${t}`);
  }

  if (Array.isArray(value)) {
    const items = value.map((item) => (item === undefined ? "null" : canonicalizeJson(item)));
    return `[${items.join(",")}]`;
  }

  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const entries = keys.map((k) => `${JSON.stringify(k)}:${canonicalizeJson(obj[k])}`);
  return `{${entries.join(",")}}`;
}

/**
 * Generates a cryptographically secure random 32-byte salt (browser + Node/Bun compatible).
 */
export function generateSalt(): Hex {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return `0x${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}` as Hex;
}

/**
 * Computes `payloadHash = keccak256(salt || utf8(canonicalPayload))`.
 * Accepts either a pre-canonicalized string or a structured payload object.
 */
export function computePayloadHash(salt: Hex, payload: string | Record<string, unknown>): Hex {
  const normalizedSalt = assertBytes32(salt, "salt");
  const canonical = typeof payload === "string" ? payload : canonicalizeJson(payload);
  return keccak256(concat([toBytes(normalizedSalt), toBytes(canonical)]));
}

/**
 * Computes `sourceRef = keccak256(abi.encode(chainId, txHash, logIndex))` for on-chain events.
 */
export function computeOnchainSourceRef(
  chainId: number | bigint,
  txHash: Hex,
  logIndex: number | bigint,
): Hex {
  const normTx = assertBytes32(txHash, "txHash");
  return keccak256(
    encodeAbiParameters(ONCHAIN_SOURCE_REF_PARAMS, [BigInt(chainId), normTx, BigInt(logIndex)]),
  );
}

/**
 * Computes `sourceRef = keccak256(utf8(requestId))` for off-chain facilitator or internal decisions.
 */
export function computeOffchainSourceRef(requestId: string): Hex {
  if (!requestId || requestId.trim().length === 0) {
    throw new Error("[Anamnesis] Offchain requestId must not be empty");
  }
  return keccak256(toBytes(requestId));
}

/**
 * Computes `recordHash = keccak256(abi.encode(version, machineId, seq, prevHash, timestamp, type, evidence, sourceRef, payloadHash))`.
 */
export function computeRecordHash(record: AnamnesisRecordFields): Hex {
  const machineId = assertBytes32(record.machineId, "machineId");
  const prevHash = assertBytes32(record.prevHash, "prevHash");
  const sourceRef = assertBytes32(record.sourceRef, "sourceRef");
  const payloadHash = assertBytes32(record.payloadHash, "payloadHash");

  if (record.seq < 1n) {
    throw new Error("[Anamnesis] Record seq must be >= 1");
  }

  return keccak256(
    encodeAbiParameters(RECORD_HASH_PARAMS, [
      record.version,
      machineId,
      record.seq,
      prevHash,
      record.timestamp,
      record.type,
      record.evidence,
      sourceRef,
      payloadHash,
    ]),
  );
}

/**
 * Computes `machineLeaf = keccak256(abi.encode(machineId, fromSeq, toSeq, machineRoot, lastRecordHash))`.
 */
export function computeMachineLeaf(params: {
  machineId: Hex;
  fromSeq: bigint;
  toSeq: bigint;
  machineRoot: Hex;
  lastRecordHash: Hex;
}): Hex {
  return keccak256(
    encodeAbiParameters(MACHINE_LEAF_PARAMS, [
      assertBytes32(params.machineId, "machineId"),
      params.fromSeq,
      params.toSeq,
      assertBytes32(params.machineRoot, "machineRoot"),
      assertBytes32(params.lastRecordHash, "lastRecordHash"),
    ]),
  );
}

/**
 * OpenZeppelin-compatible commutative sorted-pair keccak256 hash.
 */
export function hashMerklePair(a: Hex, b: Hex): Hex {
  const normA = assertBytes32(a, "merkle node A");
  const normB = assertBytes32(b, "merkle node B");
  return normA <= normB ? keccak256(concat([normA, normB])) : keccak256(concat([normB, normA]));
}

/**
 * Raw-leaf sorted-pair Merkle tree compatible with OpenZeppelin `MerkleProof.verify(proof, root, leaf)`.
 * Unlike `StandardMerkleTree`, leaves are NOT double-hashed so contract leaves (`recordHash`, `machineLeaf`)
 * verify directly on-chain.
 */
export class SortedMerkleTree {
  readonly leaves: Hex[];
  readonly layers: Hex[][];
  readonly root: Hex;

  constructor(leaves: Hex[]) {
    if (leaves.length === 0) {
      throw new Error("[Anamnesis] Cannot build Merkle tree with zero leaves");
    }

    this.leaves = leaves.map((leaf, idx) => assertBytes32(leaf, `leaf[${idx}]`));
    this.layers = [this.leaves];

    let current = this.leaves;
    while (current.length > 1) {
      const next: Hex[] = [];
      for (let i = 0; i < current.length; i += 2) {
        if (i + 1 < current.length) {
          next.push(hashMerklePair(current[i], current[i + 1]));
        } else {
          // Promote odd node to the next level without duplication (compatible with OZ MerkleProof)
          next.push(current[i]);
        }
      }
      this.layers.push(next);
      current = next;
    }

    this.root = current[0];
  }

  getProof(index: number): Hex[] {
    if (index < 0 || index >= this.leaves.length) {
      throw new Error(
        `[Anamnesis] Leaf index ${index} out of bounds (0..${this.leaves.length - 1})`,
      );
    }
    const proof: Hex[] = [];
    let idx = index;

    for (let layerIdx = 0; layerIdx < this.layers.length - 1; layerIdx++) {
      const layer = this.layers[layerIdx];
      const pairIdx = idx % 2 === 0 ? idx + 1 : idx - 1;
      if (pairIdx < layer.length) {
        proof.push(layer[pairIdx]);
      }
      idx = Math.floor(idx / 2);
    }

    return proof;
  }
}

/**
 * Verifies a Merkle proof against a root and raw leaf using OpenZeppelin sorted-pair hashing.
 */
export function verifyMerkleProof(proof: readonly Hex[], root: Hex, leaf: Hex): boolean {
  let computed = assertBytes32(leaf, "leaf");
  const expectedRoot = assertBytes32(root, "root");

  for (const element of proof) {
    computed = hashMerklePair(computed, element);
  }

  return computed === expectedRoot;
}

/**
 * Builds Tier-1 Merkle tree for one machine's records inside an epoch.
 * Records are sorted strictly by ascending `seq` with no gaps allowed inside the batch.
 */
export function buildMachineMerkleBundle(input: MachineMerkleInput): MachineMerkleBundle {
  const machineId = assertBytes32(input.machineId, "machineId");
  if (input.records.length === 0) {
    throw new Error(`[Anamnesis] Machine ${machineId} has no records to build Merkle bundle`);
  }

  const sorted = [...input.records].sort((a, b) => (a.seq < b.seq ? -1 : a.seq > b.seq ? 1 : 0));
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].seq !== sorted[i - 1].seq + 1n) {
      throw new Error(
        `[Anamnesis] Non-contiguous seq inside machine epoch batch for ${machineId}: expected ${sorted[i - 1].seq + 1n}, got ${sorted[i].seq}`,
      );
    }
  }

  const leaves = sorted.map((r) => assertBytes32(r.recordHash, `recordHash(seq=${r.seq})`));
  const tree = new SortedMerkleTree(leaves);

  const proofsBySeq: Record<string, Hex[]> = {};
  for (let i = 0; i < sorted.length; i++) {
    proofsBySeq[sorted[i].seq.toString()] = tree.getProof(i);
  }

  const fromSeq = sorted[0].seq;
  const toSeq = sorted[sorted.length - 1].seq;
  const machineRoot = tree.root;
  const lastRecordHash = leaves[leaves.length - 1];

  const machineLeaf = computeMachineLeaf({
    machineId,
    fromSeq,
    toSeq,
    machineRoot,
    lastRecordHash,
  });

  return {
    machineId,
    fromSeq,
    toSeq,
    machineRoot,
    lastRecordHash,
    machineLeaf,
    proofsBySeq,
  };
}

/**
 * Builds Tier-2 Epoch Merkle tree combining all active machines in the epoch.
 * Machines are sorted lexicographically by normalized `machineId`.
 */
export function buildEpochMerkleBundle(inputs: MachineMerkleInput[]): EpochMerkleBundle {
  if (inputs.length === 0) {
    throw new Error("[Anamnesis] Cannot build an epoch Merkle bundle with zero machines");
  }

  const machineBundles = inputs
    .map((m) => buildMachineMerkleBundle(m))
    .sort((a, b) => (a.machineId < b.machineId ? -1 : a.machineId > b.machineId ? 1 : 0));

  for (let i = 1; i < machineBundles.length; i++) {
    if (machineBundles[i].machineId === machineBundles[i - 1].machineId) {
      throw new Error(`[Anamnesis] Duplicate machineId in epoch: ${machineBundles[i].machineId}`);
    }
  }

  const epochTree = new SortedMerkleTree(machineBundles.map((b) => b.machineLeaf));
  const proofsByMachineId: Record<string, Hex[]> = {};
  let totalRecords = 0;

  for (let i = 0; i < machineBundles.length; i++) {
    const bundle = machineBundles[i];
    proofsByMachineId[bundle.machineId] = epochTree.getProof(i);
    totalRecords += Number(bundle.toSeq - bundle.fromSeq + 1n);
  }

  return {
    epochRoot: epochTree.root,
    machineCount: machineBundles.length,
    recordCount: totalRecords,
    machines: machineBundles,
    proofsByMachineId,
  };
}
