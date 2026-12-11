import { ponder } from "@/generated";
import { decodeFunctionData, erc20Abi, toFunctionSelector } from "viem";
import { findContractAddress } from "@heph/shared/contracts";
import {
  accountActivity,
  accountSessionKeys,
  burns,
  dailyMachineSpend,
  fleetPlans,
  machineAccounts,
  machineAgents,
  machineEvents,
  machines,
  operators,
  paymasterCharges,
  passportBroadcasts,
  policyViolations,
  protocolFees,
  sentinelEvents,
  stakes,
  subscriptions,
  swaps,
  sweeps,
} from "../ponder.schema";

const chainId = Number(
  process.env.CHAIN_ID ??
    (process.env.RPC_URL?.includes("127.0.0.1") || process.env.RPC_URL?.includes("localhost")
      ? 31337
      : 46630),
);
const canonicalUsdgAddress = (
  findContractAddress(chainId, "USDG") ??
  (chainId === 31337 || chainId === 46630
    ? (findContractAddress(31337, "USDG") ?? findContractAddress(46630, "USDG"))
    : undefined) ??
  "0x0000000000000000000000000000000000000000"
).toLowerCase();

/** A new operator row. */
function newOperator(
  id: string,
  createdAt: bigint,
  change: { guardian?: string; fleetFrozen?: boolean },
) {
  return {
    id,
    guardian: null,
    fleetFrozen: false,
    displayName: `Operator ${id.slice(0, 6)}`,
    createdAt,
    ...change,
  };
}

/** Text chosen by whoever sent the transaction: PostgreSQL cannot store the NUL character. */
function storableText(text: string): string {
  return text.replaceAll("\u0000", "");
}

// --- MachineRegistry Event Handlers ---

ponder.on("MachineRegistry:MachineRegistered", async ({ event, context }) => {
  const operatorAddress = event.args.operator.toLowerCase();

  // Ensure the operator record exists idempotently
  const existingOperator = await context.db.find(operators, {
    id: operatorAddress,
  });

  if (!existingOperator) {
    try {
      await context.db
        .insert(operators)
        .values(newOperator(operatorAddress, event.block.timestamp, {}));
    } catch {
      // Idempotent: the operator record is already stored by the parent transaction
    }
  }

  // Store the new machine record
  await context.db.insert(machines).values({
    id: event.args.machineId,
    account: event.args.account.toLowerCase(),
    operator: operatorAddress,
    signer: event.args.signer.toLowerCase(),
    attestationHash: event.args.attestationHash,
    attestationValid: false,
    tier: 0, // Bronze
    frozen: false,
    maxUsdgOutPerSwap: 0n, // Updated from the on-chain PolicyUpdated event
    dailyUsdgOutCap: 0n, // Updated from the on-chain PolicyUpdated event
    policyEnabled: false,
    registeredAt: event.block.timestamp,
    registeredBlock: event.block.number,
    registeredTx: event.transaction.hash,
    lastActiveAt: event.block.timestamp,
  });
});

ponder.on("MachineRegistry:SignerUpdated", async ({ event, context }) => {
  await context.db.update(machines, { id: event.args.machineId }).set({
    signer: event.args.newSigner.toLowerCase(),
  });
});

ponder.on("MachineRegistry:PolicyUpdated", async ({ event, context }) => {
  await context.db.update(machines, { id: event.args.machineId }).set({
    maxUsdgOutPerSwap: BigInt(event.args.maxUsdgOutPerSwap),
    dailyUsdgOutCap: BigInt(event.args.dailyUsdgOutCap),
    policyEnabled: event.args.enabled,
  });
  await context.db.insert(machineEvents).values({
    id: `${event.transaction.hash}:${event.log.logIndex}`,
    machineId: event.args.machineId,
    kind: "policy_updated",
    maxUsdgOutPerSwap: BigInt(event.args.maxUsdgOutPerSwap),
    dailyUsdgOutCap: BigInt(event.args.dailyUsdgOutCap),
    enabled: event.args.enabled,
    txHash: event.transaction.hash,
    blockNumber: event.block.number,
    blockTimestamp: event.block.timestamp,
  });
});

ponder.on("MachineRegistry:MachineFrozen", async ({ event, context }) => {
  await context.db.update(machines, { id: event.args.machineId }).set({
    frozen: true,
  });
  await context.db.insert(machineEvents).values({
    id: `${event.transaction.hash}:${event.log.logIndex}`,
    machineId: event.args.machineId,
    kind: "frozen",
    actor: event.args.by.toLowerCase(),
    txHash: event.transaction.hash,
    blockNumber: event.block.number,
    blockTimestamp: event.block.timestamp,
  });
});

ponder.on("MachineRegistry:MachineUnfrozen", async ({ event, context }) => {
  await context.db.update(machines, { id: event.args.machineId }).set({
    frozen: false,
  });
  await context.db.insert(machineEvents).values({
    id: `${event.transaction.hash}:${event.log.logIndex}`,
    machineId: event.args.machineId,
    kind: "unfrozen",
    actor: event.args.by.toLowerCase(),
    txHash: event.transaction.hash,
    blockNumber: event.block.number,
    blockTimestamp: event.block.timestamp,
  });
});

// Any wallet may set a guardian or freeze "its fleet", also one that never registered a
// machine, so these events create the operator row when it does not exist. Updating a missing
// row would stop the indexer.
ponder.on("MachineRegistry:FleetFrozen", async ({ event, context }) => {
  const operatorAddress = event.args.operator.toLowerCase();
  await context.db
    .insert(operators)
    .values(newOperator(operatorAddress, event.block.timestamp, { fleetFrozen: true }))
    .onConflictDoUpdate({ fleetFrozen: true });
});

ponder.on("MachineRegistry:FleetUnfrozen", async ({ event, context }) => {
  const operatorAddress = event.args.operator.toLowerCase();
  await context.db
    .insert(operators)
    .values(newOperator(operatorAddress, event.block.timestamp, {}))
    .onConflictDoUpdate({ fleetFrozen: false });
});

ponder.on("MachineRegistry:GuardianUpdated", async ({ event, context }) => {
  const operatorAddress = event.args.operator.toLowerCase();
  const guardian = event.args.guardian.toLowerCase();
  await context.db
    .insert(operators)
    .values(newOperator(operatorAddress, event.block.timestamp, { guardian }))
    .onConflictDoUpdate({ guardian });
});

ponder.on("MachineRegistry:AttestationUpdated", async ({ event, context }) => {
  const existingMachine = await context.db.find(machines, { id: event.args.machineId });
  let nextTier = existingMachine?.tier ?? 0;
  if (event.args.valid && nextTier < 1) {
    nextTier = 1; // Verified hardware attestation unlocks Silver Tier access
  }
  await context.db.update(machines, { id: event.args.machineId }).set({
    attestationHash: event.args.attestationHash,
    attestationValid: event.args.valid,
    tier: nextTier,
  });
});

ponder.on("MachineRegistry:ViolationReported", async ({ event, context }) => {
  await context.db.insert(policyViolations).values({
    id: `${event.transaction.hash}:${event.log.logIndex}`,
    machineId: event.args.machineId,
    evidenceHash: event.args.evidenceHash,
    reportedBy: event.args.by.toLowerCase(),
    txHash: event.transaction.hash,
    blockTimestamp: event.block.timestamp,
  });
  await context.db.insert(machineEvents).values({
    id: `${event.transaction.hash}:${event.log.logIndex}`,
    machineId: event.args.machineId,
    kind: "violation",
    actor: event.args.by.toLowerCase(),
    detail: event.args.evidenceHash,
    txHash: event.transaction.hash,
    blockNumber: event.block.number,
    blockTimestamp: event.block.timestamp,
  });
});

ponder.on("MachineRegistry:SpendConsumed", async ({ event, context }) => {
  const spendId = `${event.args.machineId}:${event.args.day}`;
  const existingSpend = await context.db.find(dailyMachineSpend, { id: spendId });

  if (existingSpend) {
    await context.db.update(dailyMachineSpend, { id: spendId }).set({
      usdgOut: event.args.usdgOut,
      totalToday: event.args.totalToday,
      blockTimestamp: event.block.timestamp,
    });
  } else {
    await context.db.insert(dailyMachineSpend).values({
      id: spendId,
      machineId: event.args.machineId,
      day: event.args.day,
      usdgOut: event.args.usdgOut,
      totalToday: event.args.totalToday,
      blockTimestamp: event.block.timestamp,
    });
  }
});

// --- HephRouter Event Handlers ---

ponder.on("HephRouter:MachineSwap", async ({ event, context }) => {
  const swapId = `${event.transaction.hash}:${event.log.logIndex}`;

  await context.db.insert(swaps).values({
    id: swapId,
    machineId: event.args.machineId,
    account: event.args.account.toLowerCase(),
    tokenIn: event.args.tokenIn.toLowerCase(),
    tokenOut: canonicalUsdgAddress,
    amountIn: event.args.amountIn,
    amountOut: event.args.amountOut,
    usdgOut: event.args.amountOut,
    protocolFee: event.args.protocolFee,
    txHash: event.transaction.hash,
    blockNumber: event.block.number,
    blockTimestamp: event.block.timestamp,
  });

  // Update the machine's last-active timestamp
  const existingMachine = await context.db.find(machines, {
    id: event.args.machineId,
  });

  if (existingMachine) {
    await context.db.update(machines, { id: event.args.machineId }).set({
      lastActiveAt: event.block.timestamp,
    });
  }
});

// --- HephHook Event Handlers ---

ponder.on("HephHook:ProtocolFeeCollected", async ({ event, context }) => {
  await context.db.insert(protocolFees).values({
    id: `${event.transaction.hash}:${event.log.logIndex}`,
    machineId: event.args.machineId,
    amount: event.args.protocolFee,
    txHash: event.transaction.hash,
    blockNumber: event.block.number,
    blockTimestamp: event.block.timestamp,
  });
});

// --- BurnVault Event Handlers ---

ponder.on("BurnVault:Forged", async ({ event, context }) => {
  await context.db.insert(burns).values({
    id: `${event.transaction.hash}:${event.log.logIndex}`,
    source: "BurnVault",
    amountHeph: event.args.amount,
    txHash: event.transaction.hash,
    blockTimestamp: event.block.timestamp,
  });
});

// --- HephStake Event Handlers ---

ponder.on("HephStake:Staked", async ({ event, context }) => {
  const operatorAddress = event.args.operator.toLowerCase();
  const existingStake = await context.db.find(stakes, { id: operatorAddress });

  if (existingStake) {
    await context.db.update(stakes, { id: operatorAddress }).set({
      amountHeph: existingStake.amountHeph + event.args.amount,
      updatedAt: event.block.timestamp,
      txHash: event.transaction.hash,
    });
  } else {
    await context.db.insert(stakes).values({
      id: operatorAddress,
      amountHeph: event.args.amount,
      unbondingAmount: 0n,
      unbondingUnlockTime: 0n,
      updatedAt: event.block.timestamp,
      txHash: event.transaction.hash,
    });
  }
});

ponder.on("HephStake:UnstakeRequested", async ({ event, context }) => {
  const operatorAddress = event.args.operator.toLowerCase();
  const existingStake = await context.db.find(stakes, { id: operatorAddress });

  if (existingStake) {
    const newActive =
      existingStake.amountHeph > event.args.amount
        ? existingStake.amountHeph - event.args.amount
        : 0n;
    await context.db.update(stakes, { id: operatorAddress }).set({
      amountHeph: newActive,
      unbondingAmount: existingStake.unbondingAmount + event.args.amount,
      unbondingUnlockTime: BigInt(event.args.unlockTime),
      updatedAt: event.block.timestamp,
      txHash: event.transaction.hash,
    });
  }
});

ponder.on("HephStake:UnstakeCancelled", async ({ event, context }) => {
  const operatorAddress = event.args.operator.toLowerCase();
  const existingStake = await context.db.find(stakes, { id: operatorAddress });

  if (existingStake) {
    const newUnbonding =
      existingStake.unbondingAmount > event.args.amount
        ? existingStake.unbondingAmount - event.args.amount
        : 0n;
    await context.db.update(stakes, { id: operatorAddress }).set({
      amountHeph: existingStake.amountHeph + event.args.amount,
      unbondingAmount: newUnbonding,
      unbondingUnlockTime: 0n,
      updatedAt: event.block.timestamp,
      txHash: event.transaction.hash,
    });
  }
});

ponder.on("HephStake:Withdrawn", async ({ event, context }) => {
  const operatorAddress = event.args.operator.toLowerCase();
  const existingStake = await context.db.find(stakes, { id: operatorAddress });

  if (existingStake) {
    const newUnbonding =
      existingStake.unbondingAmount > event.args.amount
        ? existingStake.unbondingAmount - event.args.amount
        : 0n;
    await context.db.update(stakes, { id: operatorAddress }).set({
      unbondingAmount: newUnbonding,
      unbondingUnlockTime: 0n,
      updatedAt: event.block.timestamp,
      txHash: event.transaction.hash,
    });
  }
});

ponder.on("HephStake:Slashed", async ({ event, context }) => {
  const operatorAddress = event.args.operator.toLowerCase();
  const existingStake = await context.db.find(stakes, { id: operatorAddress });

  if (existingStake) {
    let remainingSlash = event.args.amount;
    let newActive = existingStake.amountHeph;
    let newUnbonding = existingStake.unbondingAmount;

    if (newActive >= remainingSlash) {
      newActive -= remainingSlash;
    } else {
      remainingSlash -= newActive;
      newActive = 0n;
      newUnbonding = newUnbonding > remainingSlash ? newUnbonding - remainingSlash : 0n;
    }

    await context.db.update(stakes, { id: operatorAddress }).set({
      amountHeph: newActive,
      unbondingAmount: newUnbonding,
      updatedAt: event.block.timestamp,
      txHash: event.transaction.hash,
    });
  }
});

// --- FleetSubscription Event Handlers ---

ponder.on("FleetSubscription:SubscribedFleetPro", async ({ event, context }) => {
  const fleetId = event.args.fleetId;
  const subscriber = event.args.operator.toLowerCase();

  await context.db.insert(subscriptions).values({
    id: `${event.transaction.hash}:${event.log.logIndex}`,
    fleetId,
    subscriber,
    plan: "FLEET_PRO",
    deviceCount: 0,
    months: event.args.months,
    validUntil: event.args.validUntil,
    costUsdg: event.args.amountPaid,
    txHash: event.transaction.hash,
    blockTimestamp: event.block.timestamp,
  });

  const existingPlan = await context.db.find(fleetPlans, { id: fleetId });
  if (existingPlan) {
    await context.db.update(fleetPlans, { id: fleetId }).set({
      owner: subscriber,
      fleetProValidUntil: event.args.validUntil,
      totalSpentUsdg: existingPlan.totalSpentUsdg + event.args.amountPaid,
      updatedAt: event.block.timestamp,
    });
  } else {
    await context.db.insert(fleetPlans).values({
      id: fleetId,
      owner: subscriber,
      fleetProValidUntil: event.args.validUntil,
      sdkDevicesCovered: 0,
      sdkValidUntil: 0n,
      totalSpentUsdg: event.args.amountPaid,
      updatedAt: event.block.timestamp,
    });
  }
});

ponder.on("FleetSubscription:SubscribedDevices", async ({ event, context }) => {
  const fleetId = event.args.fleetId;
  const subscriber = event.args.operator.toLowerCase();

  await context.db.insert(subscriptions).values({
    id: `${event.transaction.hash}:${event.log.logIndex}`,
    fleetId,
    subscriber,
    plan: "SDK_DEVICE",
    deviceCount: Number(event.args.deviceCount),
    months: event.args.months,
    validUntil: event.args.validUntil,
    costUsdg: event.args.amountPaid,
    txHash: event.transaction.hash,
    blockTimestamp: event.block.timestamp,
  });

  const existingPlan = await context.db.find(fleetPlans, { id: fleetId });
  if (existingPlan) {
    await context.db.update(fleetPlans, { id: fleetId }).set({
      owner: subscriber,
      sdkDevicesCovered: Number(event.args.deviceCount),
      sdkValidUntil: event.args.validUntil,
      totalSpentUsdg: existingPlan.totalSpentUsdg + event.args.amountPaid,
      updatedAt: event.block.timestamp,
    });
  } else {
    await context.db.insert(fleetPlans).values({
      id: fleetId,
      owner: subscriber,
      fleetProValidUntil: 0n,
      sdkDevicesCovered: Number(event.args.deviceCount),
      sdkValidUntil: event.args.validUntil,
      totalSpentUsdg: event.args.amountPaid,
      updatedAt: event.block.timestamp,
    });
  }
});

// --- SurplusSweeper Event Handlers ---

ponder.on("SurplusSweeper:SurplusSwept", async ({ event, context }) => {
  await context.db.insert(sweeps).values({
    id: `${event.transaction.hash}:${event.log.logIndex}`,
    machineId: event.args.machineId,
    account: event.args.account.toLowerCase(),
    destination: event.args.destination.toLowerCase(),
    token: event.args.token.toLowerCase(),
    amount: event.args.surplusAmount,
    reserveThreshold: event.args.reserveRemaining,
    txHash: event.transaction.hash,
    blockTimestamp: event.block.timestamp,
  });
});

// --- HephPaymaster Event Handlers ---

ponder.on("HephPaymaster:GasCharged", async ({ event, context }) => {
  await context.db.insert(paymasterCharges).values({
    id: `${event.transaction.hash}:${event.log.logIndex}`,
    account: event.args.account.toLowerCase(),
    usdgCharged: event.args.usdgCharged,
    actualGasCostWei: event.args.actualGasCostWei,
    txHash: event.transaction.hash,
    blockNumber: event.block.number,
    blockTimestamp: event.block.timestamp,
  });
});

// --- Machine Passport (PASS-006): accounts, session keys, agents, activity ---

// Both account versions emit the same factory and session-key events.
for (const factory of ["HephAccountFactory", "HephAccountFactoryV2"] as const) {
  ponder.on(`${factory}:AccountCreated`, async ({ event, context }) => {
    await context.db
      .insert(machineAccounts)
      .values({
        id: event.args.account.toLowerCase(),
        owner: event.args.owner.toLowerCase(),
        initialSessionKey: event.args.sessionKey.toLowerCase(),
        salt: event.args.salt,
        createdAt: event.block.timestamp,
        createdTx: event.transaction.hash,
      })
      .onConflictDoNothing();
  });
}

for (const source of ["HephAccount", "HephAccountV2"] as const) {
  ponder.on(`${source}:SessionKeyUpdated`, async ({ event, context }) => {
    const account = event.log.address.toLowerCase();
    await context.db
      .insert(accountSessionKeys)
      .values({
        id: account,
        sessionKey: event.args.newKey.toLowerCase(),
        validUntil: BigInt(event.args.validUntil),
        validAfter: BigInt(event.args.validAfter),
        revoked: false,
        updatedAt: event.block.timestamp,
      })
      .onConflictDoUpdate({
        sessionKey: event.args.newKey.toLowerCase(),
        validUntil: BigInt(event.args.validUntil),
        validAfter: BigInt(event.args.validAfter),
        revoked: false,
        updatedAt: event.block.timestamp,
      });
  });

  ponder.on(`${source}:SessionKeyRevoked`, async ({ event, context }) => {
    const account = event.log.address.toLowerCase();
    await context.db
      .insert(accountSessionKeys)
      .values({ id: account, revoked: true, updatedAt: event.block.timestamp })
      .onConflictDoUpdate({ revoked: true, updatedAt: event.block.timestamp });
  });
}

ponder.on("MachineRegistry:AgentRegistered", async ({ event, context }) => {
  // agentId in the contract = machineId; the label from agentUri is informational only.
  await context.db
    .insert(machineAgents)
    .values({
      id: event.args.agentId,
      agentId: event.args.agentId,
      agentUri: storableText(event.args.agentUri),
      registeredAt: event.block.timestamp,
    })
    .onConflictDoNothing();
});

for (const source of ["HephAccount", "HephAccountV2"] as const) {
  ponder.on(`${source}:Executed`, async ({ event, context }) => {
    const base = {
      id: `${event.transaction.hash}:${event.log.logIndex}`,
      account: event.log.address.toLowerCase(),
      dest: event.args.dest.toLowerCase(),
      value: event.args.value,
      txHash: event.transaction.hash,
      blockNumber: event.block.number,
      blockTimestamp: event.block.timestamp,
    };
    const selector = event.args.data.length >= 10 ? event.args.data.slice(0, 10) : null;

    if (event.args.dest.toLowerCase() === canonicalUsdgAddress) {
      try {
        const decoded = decodeFunctionData({ abi: erc20Abi, data: event.args.data });
        if (decoded.functionName === "transfer") {
          const [to, amount] = decoded.args;
          await context.db.insert(accountActivity).values({
            ...base,
            kind: "usdg_transfer",
            counterparty: to.toLowerCase(),
            amount,
            selector,
          });
          return;
        }
      } catch {
        // calldata is not a known ERC-20 call: record as a plain call
      }
    }
    await context.db.insert(accountActivity).values({ ...base, kind: "call", selector });
  });
}

/** `HephAccountV2.pay`: a USDG payment the account made itself, recorded like a transfer. */
const PAY_SELECTOR = toFunctionSelector("pay(address,uint256)");

ponder.on("HephAccountV2:Paid", async ({ event, context }) => {
  await context.db.insert(accountActivity).values({
    id: `${event.transaction.hash}:${event.log.logIndex}`,
    account: event.log.address.toLowerCase(),
    kind: "usdg_transfer",
    dest: canonicalUsdgAddress,
    value: 0n,
    counterparty: event.args.recipient.toLowerCase(),
    amount: event.args.amount,
    selector: PAY_SELECTOR,
    txHash: event.transaction.hash,
    blockNumber: event.block.number,
    blockTimestamp: event.block.timestamp,
  });
});

// --- SentinelGuardianModule Event Handlers ---

ponder.on("SentinelGuardianModule:SentinelMachineFrozen", async ({ event, context }) => {
  await context.db.insert(sentinelEvents).values({
    id: `${event.transaction.hash}:${event.log.logIndex}`,
    kind: "machine_frozen",
    machineId: event.args.machineId,
    operator: null,
    triggeredBy: event.args.triggeredBy.toLowerCase(),
    reasonCode: event.args.reasonCode,
    enabled: null,
    txHash: event.transaction.hash,
    blockNumber: event.block.number,
    blockTimestamp: event.block.timestamp,
  });
});

ponder.on("SentinelGuardianModule:SentinelFleetFrozen", async ({ event, context }) => {
  await context.db.insert(sentinelEvents).values({
    id: `${event.transaction.hash}:${event.log.logIndex}`,
    kind: "fleet_frozen",
    machineId: null,
    operator: event.args.operator.toLowerCase(),
    triggeredBy: event.args.triggeredBy.toLowerCase(),
    reasonCode: event.args.reasonCode,
    enabled: null,
    txHash: event.transaction.hash,
    blockNumber: event.block.number,
    blockTimestamp: event.block.timestamp,
  });
});

ponder.on("SentinelGuardianModule:SentinelGuardedUpdated", async ({ event, context }) => {
  await context.db.insert(sentinelEvents).values({
    id: `${event.transaction.hash}:${event.log.logIndex}`,
    kind: "machine_guarded",
    machineId: event.args.machineId,
    operator: event.args.operator.toLowerCase(),
    triggeredBy: event.args.operator.toLowerCase(),
    reasonCode: null,
    enabled: event.args.enabled,
    txHash: event.transaction.hash,
    blockNumber: event.block.number,
    blockTimestamp: event.block.timestamp,
  });
});

ponder.on("SentinelGuardianModule:SentinelFleetGuardedUpdated", async ({ event, context }) => {
  await context.db.insert(sentinelEvents).values({
    id: `${event.transaction.hash}:${event.log.logIndex}`,
    kind: "fleet_guarded",
    machineId: null,
    operator: event.args.operator.toLowerCase(),
    triggeredBy: event.args.operator.toLowerCase(),
    reasonCode: null,
    enabled: event.args.enabled,
    txHash: event.transaction.hash,
    blockNumber: event.block.number,
    blockTimestamp: event.block.timestamp,
  });
});

// --- PassportBroadcaster Event Handlers ---

ponder.on("PassportBroadcaster:PassportBroadcasted", async ({ event, context }) => {
  await context.db.insert(passportBroadcasts).values({
    id: `${event.transaction.hash}:${event.log.logIndex}`,
    machineId: event.args.machineId,
    dstEid: Number(event.args.dstEid),
    version: event.args.version,
    operator: event.args.state.operator.toLowerCase(),
    smartAccount: event.args.state.smartAccount.toLowerCase(),
    tier: Number(event.args.state.tier),
    machineFrozen: event.args.state.machineFrozen,
    fleetFrozen: event.args.state.fleetFrozen,
    txHash: event.transaction.hash,
    blockNumber: event.block.number,
    blockTimestamp: event.block.timestamp,
  });
});
