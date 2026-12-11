import { keccak256, toBytes, type Address, type Hex } from "viem";
import { canonicalizeJson } from "./crypto";

/**
 * HEPH v1.7 "Histor" witness protocol: what a machine signs about itself.
 * Shared by the backend, device software and third-party verifiers.
 */

export const HISTOR_WITNESS_KINDS = ["FIRMWARE_REPORTED", "HEALTH_REPORT"] as const;
export type HistorWitnessKind = (typeof HISTOR_WITNESS_KINDS)[number];

/** Accepted clock difference between the machine timestamp and the server. */
export const HISTOR_TIMESTAMP_TOLERANCE_SECONDS = 120;

/** Largest witnessSeq the backend stores (32-bit signed integer). */
export const HISTOR_MAX_WITNESS_SEQ = 2_147_483_647;

export const HISTOR_HEALTH_STATUSES = ["ok", "degraded", "fault"] as const;

export interface FirmwareReport {
  firmwareVersion: string;
}

export interface HealthReport {
  status: (typeof HISTOR_HEALTH_STATUSES)[number];
  uptimeSeconds: number;
}

export type HistorReport = FirmwareReport | HealthReport;

export interface WitnessStatement {
  machineId: Hex;
  witnessSeq: number;
  /** Unix seconds from the machine clock. */
  timestamp: number;
  kind: HistorWitnessKind;
  payloadHash: Hex;
}

export const HISTOR_WITNESS_TYPES = {
  WitnessStatement: [
    { name: "machineId", type: "bytes32" },
    { name: "witnessSeq", type: "uint64" },
    { name: "timestamp", type: "uint64" },
    { name: "kind", type: "string" },
    { name: "payloadHash", type: "bytes32" },
  ],
} as const;

export function isHistorWitnessKind(value: unknown): value is HistorWitnessKind {
  return (HISTOR_WITNESS_KINDS as readonly unknown[]).includes(value);
}

/**
 * Strict report schema. Reports are public and anchored, so unknown fields and free text
 * are rejected. Returns null when the payload does not match the schema for `kind`.
 */
export function parseHistorReport(kind: HistorWitnessKind, payload: unknown): HistorReport | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const data = payload as Record<string, unknown>;
  const keys = Object.keys(data).sort().join(",");

  if (kind === "FIRMWARE_REPORTED") {
    const version = data.firmwareVersion;
    if (keys !== "firmwareVersion" || typeof version !== "string") return null;
    return /^[A-Za-z0-9._+-]{1,64}$/.test(version) ? { firmwareVersion: version } : null;
  }

  const { status, uptimeSeconds } = data;
  if (keys !== "status,uptimeSeconds") return null;
  if (!(HISTOR_HEALTH_STATUSES as readonly unknown[]).includes(status)) return null;
  if (!Number.isSafeInteger(uptimeSeconds) || (uptimeSeconds as number) < 0) return null;
  return {
    status: status as HealthReport["status"],
    uptimeSeconds: uptimeSeconds as number,
  };
}

/** keccak256 of the canonical JSON form of a report. */
export function computeWitnessPayloadHash(report: HistorReport): Hex {
  return keccak256(toBytes(canonicalizeJson(report)));
}

/** EIP-712 typed data for a statement. Bound to one chain and one MachineRegistry. */
export function buildWitnessTypedData(params: {
  chainId: number;
  machineRegistry: Address;
  statement: WitnessStatement;
}) {
  const { statement } = params;
  return {
    domain: {
      name: "HEPH Histor",
      version: "1",
      chainId: params.chainId,
      verifyingContract: params.machineRegistry,
    },
    types: HISTOR_WITNESS_TYPES,
    primaryType: "WitnessStatement",
    message: {
      machineId: statement.machineId,
      witnessSeq: BigInt(statement.witnessSeq),
      timestamp: BigInt(statement.timestamp),
      kind: statement.kind,
      payloadHash: statement.payloadHash,
    },
  } as const;
}

/**
 * Witness key registration: the operator stores the key inside the machine's ERC-8004 metadata
 * with `MachineRegistry.setAgentUri`. Only a self-contained `data:` URI is accepted, so the key
 * is fully on-chain and nothing is ever fetched from a web server.
 */
export const HISTOR_AGENT_URI_PREFIX = "data:application/json;base64,";

/** Upper bound for an agent URI that carries a witness key. */
export const HISTOR_MAX_AGENT_URI_LENGTH = 8192;

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/**
 * Builds the new agent URI. `setAgentUri` overwrites the previous value, so pass the complete
 * existing metadata; every field is kept and `heph.witnessKey` is added or replaced.
 */
export function buildAgentUriWithWitnessKey(
  metadata: Record<string, unknown>,
  witnessKey: Address,
): string {
  if (!isPlainObject(metadata)) throw new Error("Agent metadata must be a JSON object");
  if (!ADDRESS_RE.test(witnessKey)) throw new Error("Invalid witness key address");
  const heph = isPlainObject(metadata.heph) ? metadata.heph : {};
  const bytes = new TextEncoder().encode(
    JSON.stringify({ ...metadata, heph: { ...heph, witnessKey } }),
  );
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const uri = `${HISTOR_AGENT_URI_PREFIX}${btoa(binary)}`;
  if (uri.length > HISTOR_MAX_AGENT_URI_LENGTH) throw new Error("Agent metadata is too large");
  return uri;
}

/** Decodes a `data:` agent URI into its metadata object, or null for any other URI. */
export function decodeAgentMetadata(uri: string): Record<string, unknown> | null {
  if (typeof uri !== "string" || uri.length > HISTOR_MAX_AGENT_URI_LENGTH) return null;
  if (!uri.startsWith(HISTOR_AGENT_URI_PREFIX)) return null;
  try {
    const binary = atob(uri.slice(HISTOR_AGENT_URI_PREFIX.length));
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    const parsed: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** The witness key declared by an agent URI (lowercase), or null. */
export function parseWitnessKeyFromAgentUri(uri: string): Address | null {
  const heph = decodeAgentMetadata(uri)?.heph;
  if (!isPlainObject(heph)) return null;
  const key = heph.witnessKey;
  if (typeof key !== "string" || !ADDRESS_RE.test(key) || /^0x0{40}$/.test(key)) return null;
  return key.toLowerCase() as Address;
}
