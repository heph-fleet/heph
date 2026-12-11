import { erc20Abi, parseEventLogs, type Address, type Log } from "viem";
import { machineRegistryAbi } from "@heph/shared/contracts";

/**
 * What a participant's four transactions must prove: this machine paid, was frozen, was
 * unfrozen, and paid again, in that order. A transaction merely succeeding proves nothing.
 */

export interface EvidenceReceipt {
  status: "success" | "reverted";
  blockNumber: bigint;
  transactionIndex: number;
  logs: Log[];
}

export interface EvidenceInput {
  machineId: string;
  machine: { account: Address; operator: Address };
  registry: Address;
  usdg: Address;
  receipts: {
    freeze: EvidenceReceipt | null;
    unfreeze: EvidenceReceipt | null;
    paymentPre: EvidenceReceipt | null;
    paymentPost: EvidenceReceipt | null;
  };
}

export interface EvidenceCheck {
  passed: boolean;
  details: string;
}

export interface EvidenceResult {
  freezeValid: EvidenceCheck;
  unfreezeValid: EvidenceCheck;
  paymentsValid: EvidenceCheck;
  timestampsValid: EvidenceCheck;
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function hasKillSwitchEvent(
  input: EvidenceInput,
  receipt: EvidenceReceipt | null,
  names: { machine: "MachineFrozen" | "MachineUnfrozen"; fleet: "FleetFrozen" | "FleetUnfrozen" },
): boolean {
  if (receipt?.status !== "success") return false;
  const events = parseEventLogs({ abi: machineRegistryAbi, logs: receipt.logs }) as unknown as {
    address: string;
    eventName: string;
    args: { machineId?: string; operator?: string };
  }[];
  return events.some(
    (event) =>
      same(event.address, input.registry) &&
      ((event.eventName === names.machine && same(event.args.machineId ?? "", input.machineId)) ||
        (event.eventName === names.fleet &&
          same(event.args.operator ?? "", input.machine.operator))),
  );
}

function paidFromMachine(input: EvidenceInput, receipt: EvidenceReceipt | null): boolean {
  if (receipt?.status !== "success") return false;
  return parseEventLogs({ abi: erc20Abi, eventName: "Transfer", logs: receipt.logs }).some(
    (event) =>
      same(event.address, input.usdg) &&
      same(event.args.from, input.machine.account) &&
      !same(event.args.to, input.machine.account) &&
      event.args.value > 0n,
  );
}

const isBefore = (a: EvidenceReceipt, b: EvidenceReceipt) =>
  a.blockNumber < b.blockNumber ||
  (a.blockNumber === b.blockNumber && a.transactionIndex < b.transactionIndex);

export function evaluatePartnerEvidence(input: EvidenceInput): EvidenceResult {
  const { freeze, unfreeze, paymentPre, paymentPost } = input.receipts;

  const frozen = hasKillSwitchEvent(input, freeze, {
    machine: "MachineFrozen",
    fleet: "FleetFrozen",
  });
  const unfrozen = hasKillSwitchEvent(input, unfreeze, {
    machine: "MachineUnfrozen",
    fleet: "FleetUnfrozen",
  });
  const paidBefore = paidFromMachine(input, paymentPre);
  const paidAfter = paidFromMachine(input, paymentPost);
  const ordered = Boolean(
    paymentPre &&
    freeze &&
    unfreeze &&
    paymentPost &&
    isBefore(paymentPre, freeze) &&
    isBefore(freeze, unfreeze) &&
    isBefore(unfreeze, paymentPost),
  );

  return {
    freezeValid: {
      passed: frozen,
      details: frozen
        ? "The transaction froze this machine in MachineRegistry."
        : "The freeze transaction does not freeze this machine in MachineRegistry.",
    },
    unfreezeValid: {
      passed: unfrozen,
      details: unfrozen
        ? "The transaction unfroze this machine in MachineRegistry."
        : "The unfreeze transaction does not unfreeze this machine in MachineRegistry.",
    },
    paymentsValid: {
      passed: paidBefore && paidAfter,
      details:
        paidBefore && paidAfter
          ? "Both payments sent USDG from the machine account."
          : `Payments must send USDG from the machine account: before the freeze (${paidBefore ? "OK" : "Failed"}), after the unfreeze (${paidAfter ? "OK" : "Failed"}).`,
    },
    timestampsValid: {
      passed: ordered,
      details: ordered
        ? "Order confirmed: payment, freeze, unfreeze, payment."
        : "The transactions must happen in this order: payment, freeze, unfreeze, payment.",
    },
  };
}

/**
 * Old evidence does not count: the machine and all four transactions must be from between
 * the opening of the cohort and the deadline.
 */
export function evaluateCampaignWindow(input: {
  opensAt: number;
  closesAt: number;
  /** Seconds, as stored onchain. */
  registeredAt: bigint | null;
  blockTimes: (bigint | null)[];
}): EvidenceCheck {
  const inside = (seconds: bigint) => {
    const ms = Number(seconds) * 1000;
    return ms >= input.opensAt && ms <= input.closesAt;
  };
  const period = `${new Date(input.opensAt).toISOString()} and ${new Date(input.closesAt).toISOString()}`;
  if (input.registeredAt === null || input.blockTimes.some((time) => time === null)) {
    return { passed: false, details: "The dates could not be read. Please try again." };
  }
  if (!inside(input.registeredAt)) {
    return { passed: false, details: `The machine must be registered between ${period}.` };
  }
  if (!input.blockTimes.every((time) => inside(time!))) {
    return { passed: false, details: `All four transactions must be made between ${period}.` };
  }
  return {
    passed: true,
    details: "The machine and all transactions are inside the campaign dates.",
  };
}
