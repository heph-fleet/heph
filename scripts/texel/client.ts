import { type Address, type Hex, createPublicClient, http, keccak256, toBytes } from "viem";
import { defaultChain } from "@heph/shared/chains";
import { findContractAddress } from "@heph/shared/contracts";
import {
  type SignedEip3009Authorization,
  generateEip3009Nonce,
  getUsdgContractAddress,
  signEip3009Authorization,
} from "./eip3009";
import { existsSync, appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface TexelVoiceRequest {
  text: string;
  voiceId?: string;
  model?: string;
  machineId: string;
  privateKey: Hex;
  apiUrl?: string;
  outputFileName?: string;
}

export interface TexelPaymentReceipt {
  timestampUtc: string;
  service: "U1" | "U2" | "U3" | "U4";
  modelOrGpu: string;
  payerType: "machine" | "operator";
  payerAddress: Address;
  machineId: string;
  texelOutputId: string;
  credits: string;
  usdg: string;
  txHash: Hex;
  blockscoutUrl: string;
  outputFile: string;
  outputSha256: string;
  notes: string;
}

const LEDGER_PATH = join(process.cwd(), "evidence", "texel", "ledger.csv");

/**
 * Appends an audited payment record to evidence/texel/ledger.csv (append-only SSOT).
 */
export function appendToLedger(receipt: TexelPaymentReceipt): void {
  const line =
    [
      receipt.timestampUtc,
      receipt.service,
      receipt.modelOrGpu,
      receipt.payerType,
      receipt.payerAddress,
      receipt.machineId,
      receipt.texelOutputId,
      receipt.credits,
      receipt.usdg,
      receipt.txHash,
      receipt.blockscoutUrl,
      receipt.outputFile,
      receipt.outputSha256,
      `"${receipt.notes.replace(/"/g, '""')}"`,
    ].join(",") + "\n";

  appendFileSync(LEDGER_PATH, line, "utf8");
}

/**
 * Calculates SHA-256 digest of raw binary data.
 */
export async function computeSha256(data: Uint8Array): Promise<string> {
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Builds the standard x402 payment header string for Texel from an EIP-3009 signature.
 */
export function formatXPaymentHeader(signed: SignedEip3009Authorization): string {
  const payload = {
    scheme: "eip3009",
    from: signed.authorization.from,
    to: signed.authorization.to,
    value: signed.authorization.value.toString(),
    validAfter: signed.authorization.validAfter.toString(),
    validBefore: signed.authorization.validBefore.toString(),
    nonce: signed.authorization.nonce,
    v: signed.signature.v,
    r: signed.signature.r,
    s: signed.signature.s,
    signature: signed.signature.raw,
    tokenAddress: signed.domain.verifyingContract,
    chainId: signed.domain.chainId,
  };
  return Buffer.from(JSON.stringify(payload)).toString("base64");
}
