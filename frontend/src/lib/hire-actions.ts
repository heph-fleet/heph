import {
  encodeFunctionData,
  erc20Abi,
  isAddress,
  keccak256,
  stringToHex,
  toHex,
  type Address,
  type Hex,
} from "viem";
import { hephAccountV3Abi, hireEscrowAbi, hireRegistryAbi } from "@heph/shared/contracts";
import type { HireJob } from "./hire";

/**
 * What an operator's wallet can do for Hire. Each function builds one call and sends nothing: the
 * component simulates it and the wallet signs it. The limits mirror the contract constants of
 * phase 2.1a, so a mistake shows before the wallet opens; the contract still decides.
 */
export const HIRE_UI_LIMITS = {
  maxPriceUnits: 500_000n,
  minDurationSec: 3_600,
  maxDurationSec: 604_800,
  /** Total the escrow holds at a time; also the most an allowance or daily cap may be here. */
  maxEscrowUnits: 10_000_000n,
} as const;

export interface HireCall {
  to: Address;
  data: Hex;
}

/** USDG written with up to 6 decimals, as units. Null for anything else, and for zero. */
export function parseUsdgUnits(text: string): bigint | null {
  const match = /^(\d+)(?:\.(\d{1,6}))?$/.exec(text.trim());
  if (!match) return null;
  const units = BigInt(match[1]!) * 1_000_000n + BigInt((match[2] ?? "").padEnd(6, "0") || "0");
  return units > 0n ? units : null;
}

/** A job type such as `data.report`, stored as 32 bytes. 1 to 32 printable characters. */
export function jobTypeToBytes32(text: string): Hex | null {
  if (!/^[\x21-\x7e][\x20-\x7e]{0,31}$/.test(text) || text.trim() !== text) return null;
  return stringToHex(text, { size: 32 });
}

export type OfferInput = { jobType: string; price: string; durationHours: string };

export function checkOffer(
  input: OfferInput,
): { ok: true; jobType: Hex; price: bigint; durationSec: number } | { ok: false; error: string } {
  const jobType = jobTypeToBytes32(input.jobType);
  if (!jobType) return { ok: false, error: "Job type: 1 to 32 characters, such as data.report." };
  const price = parseUsdgUnits(input.price);
  if (price === null) return { ok: false, error: "Price: a USDG amount such as 0.10." };
  if (price > HIRE_UI_LIMITS.maxPriceUnits) {
    return { ok: false, error: "Price: at most 0.50 USDG per job in this phase." };
  }
  const hours = Number(input.durationHours);
  const durationSec = Math.round(hours * 3_600);
  if (
    !Number.isFinite(hours) ||
    durationSec < HIRE_UI_LIMITS.minDurationSec ||
    durationSec > HIRE_UI_LIMITS.maxDurationSec
  ) {
    return { ok: false, error: "Time to deliver: from 1 hour to 168 hours (7 days)." };
  }
  return { ok: true, jobType, price, durationSec };
}

export function buildCreateOffer(
  registry: Address,
  providerMachineId: Hex,
  offer: { jobType: Hex; price: bigint; durationSec: number },
): HireCall {
  return {
    to: registry,
    data: encodeFunctionData({
      abi: hireRegistryAbi,
      functionName: "createOffer",
      // Only HASH_MATCH (1) exists in phase 2.1a.
      args: [providerMachineId, offer.jobType, offer.price, offer.durationSec, 1],
    }),
  };
}

export function buildSetActive(registry: Address, offerId: Hex, active: boolean): HireCall {
  return {
    to: registry,
    data: encodeFunctionData({
      abi: hireRegistryAbi,
      functionName: "setActive",
      args: [offerId, active],
    }),
  };
}

export function checkWitnessKey(text: string): Address | null {
  const value = text.trim();
  if (!isAddress(value, { strict: false })) return null;
  if (/^0x0{40}$/i.test(value)) return null;
  return value as Address;
}

export function buildSetWitnessKey(registry: Address, machineId: Hex, key: Address): HireCall {
  return {
    to: registry,
    data: encodeFunctionData({
      abi: hireRegistryAbi,
      functionName: "setWitnessKey",
      args: [machineId, key],
    }),
  };
}

/** An allowance or a daily cap: 0 stops hiring, anything above what the escrow can hold is refused. */
export function checkFundingAmount(text: string, label: string, allowZero: boolean) {
  if (allowZero && /^0+(\.0+)?$/.test(text.trim())) return { ok: true as const, units: 0n };
  const units = parseUsdgUnits(text);
  if (units === null) return { ok: false as const, error: `${label}: a USDG amount such as 1.00.` };
  if (units > HIRE_UI_LIMITS.maxEscrowUnits) {
    return { ok: false as const, error: `${label}: at most 10 USDG in this phase.` };
  }
  return { ok: true as const, units };
}

/**
 * Funding option C, two calls. The approval is made by the machine's own account, which the
 * operator (the account's owner) tells to run it; the daily cap is set by the operator.
 */
export function buildFunding(params: {
  account: Address;
  usdg: Address;
  escrow: Address;
  machineId: Hex;
  allowanceUnits: bigint;
  dailyCapUnits: bigint;
}): { approve: HireCall; setDailyCap: HireCall } {
  const approval = encodeFunctionData({
    abi: erc20Abi,
    functionName: "approve",
    args: [params.escrow, params.allowanceUnits],
  });
  return {
    approve: {
      to: params.account,
      data: encodeFunctionData({
        abi: hephAccountV3Abi,
        functionName: "execute",
        args: [params.usdg, 0n, approval],
      }),
    },
    setDailyCap: {
      to: params.escrow,
      data: encodeFunctionData({
        abi: hireEscrowAbi,
        functionName: "setBuyerDailyCap",
        args: [params.machineId, params.dailyCapUnits],
      }),
    },
  };
}

export function buildRefund(escrow: Address, jobId: Hex): HireCall {
  return {
    to: escrow,
    data: encodeFunctionData({
      abi: hireEscrowAbi,
      functionName: "refundOnTimeout",
      args: [jobId],
    }),
  };
}

/** The reason is kept off-chain; only its hash is sent. */
export function reasonHash(reason: string): Hex {
  return keccak256(toHex(reason.trim()));
}

export function buildDispute(escrow: Address, jobId: Hex, reason: string): HireCall {
  return {
    to: escrow,
    data: encodeFunctionData({
      abi: hireEscrowAbi,
      functionName: "dispute",
      args: [jobId, reasonHash(reason)],
    }),
  };
}

/**
 * Which buttons a job gets for this machine. The contract decides every time (the call is simulated
 * first), so this only hides buttons that can never apply:
 * - a buyer can dispute a delivery whose hash did not match;
 * - anyone can ask for the refund of a job that is funded, or delivered with a wrong hash.
 */
export function jobActions(job: HireJob, machineId: string) {
  const asBuyer = job.buyerMachineId?.toLowerCase() === machineId.toLowerCase();
  const wrongDelivery = job.state === "delivered" && job.resultMatched === false;
  return {
    dispute: asBuyer && wrongDelivery,
    refund: job.state === "funded" || wrongDelivery,
  };
}

/** Jobs that still hold money in escrow, and the total, for the "active escrow" line. */
export function activeEscrow(jobs: HireJob[]) {
  const open = jobs.filter((j) => ["funded", "delivered", "disputed"].includes(j.state));
  let units = 0n;
  for (const job of open) {
    const amount = job.amountUsdg ? parseUsdgUnits(job.amountUsdg) : null;
    if (amount !== null) units += amount;
  }
  return { count: open.length, units };
}
