import { index, onchainTable } from "@ponder/core";

// Smoke test Counter
export const counterIncrement = onchainTable("counter_increment", (p) => ({
  id: p.text().primaryKey(),
  by: p.bigint().notNull(),
  blockNumber: p.bigint().notNull(),
  blockTimestamp: p.bigint().notNull(),
}));

// HEPH Operators
export const operators = onchainTable("operators", (p) => ({
  id: p.text().primaryKey(), // Operator address lowercase
  guardian: p.text(),
  fleetFrozen: p.boolean().default(false).notNull(),
  displayName: p.text(),
  createdAt: p.bigint().notNull(),
}));

// HEPH Machines
export const machines = onchainTable(
  "machines",
  (p) => ({
    id: p.text().primaryKey(), // machineId hex
    account: p.text().notNull(),
    operator: p.text().notNull(),
    signer: p.text().notNull(),
    attestationHash: p.text(),
    attestationValid: p.boolean().default(false).notNull(),
    tier: p.integer().default(0).notNull(), // 0 = Bronze, 1 = Silver, 2 = Gold
    frozen: p.boolean().default(false).notNull(),
    maxUsdgOutPerSwap: p.bigint().default(0n).notNull(),
    dailyUsdgOutCap: p.bigint().default(0n).notNull(),
    policyEnabled: p.boolean().default(false).notNull(),
    registeredAt: p.bigint().notNull(),
    registeredBlock: p.bigint().notNull(),
    registeredTx: p.text().notNull(),
    lastActiveAt: p.bigint(),
  }),
  (table) => ({
    operatorIdx: index("machines_operator_idx").on(table.operator),
    registeredAtIdx: index("machines_registered_at_idx").on(table.registeredAt),
  }),
);

// HEPH Swaps
export const swaps = onchainTable(
  "swaps",
  (p) => ({
    id: p.text().primaryKey(), // `${txHash}:${logIndex}`
    machineId: p.text().notNull(),
    account: p.text().notNull(),
    tokenIn: p.text().notNull(),
    tokenOut: p.text().notNull(),
    amountIn: p.bigint().notNull(),
    amountOut: p.bigint().notNull(),
    usdgOut: p.bigint().notNull(),
    lpFee: p.bigint(),
    protocolFee: p.bigint(),
    tier: p.integer(),
    nonce: p.bigint(),
    txHash: p.text().notNull(),
    blockNumber: p.bigint().notNull(),
    blockTimestamp: p.bigint().notNull(),
  }),
  (table) => ({
    machineBlockIdx: index("swaps_machine_block_idx").on(table.machineId, table.blockTimestamp),
    accountIdx: index("swaps_account_idx").on(table.account),
  }),
);

// HEPH Daily Machine Spend Tracking
export const dailyMachineSpend = onchainTable(
  "daily_machine_spend",
  (p) => ({
    id: p.text().primaryKey(), // `${machineId}:${day}`
    machineId: p.text().notNull(),
    day: p.bigint().notNull(),
    usdgOut: p.bigint().notNull(),
    totalToday: p.bigint().notNull(),
    blockTimestamp: p.bigint().notNull(),
  }),
  (table) => ({
    machineDayIdx: index("daily_spend_machine_day_idx").on(table.machineId, table.day),
  }),
);

// HEPH Protocol Fees
export const protocolFees = onchainTable(
  "protocol_fees",
  (p) => ({
    id: p.text().primaryKey(), // `${txHash}:${logIndex}`
    machineId: p.text().notNull(),
    amount: p.bigint().notNull(),
    txHash: p.text().notNull(),
    blockNumber: p.bigint().notNull(),
    blockTimestamp: p.bigint().notNull(),
  }),
  (table) => ({
    machineIdx: index("protocol_fees_machine_idx").on(table.machineId),
  }),
);

// HEPH Policy Violations
export const policyViolations = onchainTable("policy_violations", (p) => ({
  id: p.text().primaryKey(), // `${txHash}:${logIndex}`
  machineId: p.text().notNull(),
  evidenceHash: p.text().notNull(),
  reportedBy: p.text().notNull(),
  txHash: p.text().notNull(),
  blockTimestamp: p.bigint().notNull(),
}));

// HEPH Burns
export const burns = onchainTable("burns", (p) => ({
  id: p.text().primaryKey(),
  source: p.text().notNull(),
  amountHeph: p.bigint().notNull(),
  txHash: p.text().notNull(),
  blockTimestamp: p.bigint().notNull(),
}));

// HEPH Stakes
export const stakes = onchainTable("stakes", (p) => ({
  id: p.text().primaryKey(), // Operator address lowercase
  amountHeph: p.bigint().notNull(),
  unbondingAmount: p.bigint().default(0n).notNull(),
  unbondingUnlockTime: p.bigint().default(0n).notNull(),
  updatedAt: p.bigint().notNull(),
  txHash: p.text().notNull(),
}));

// HEPH Subscriptions (Fleet Pro & Forge SDK)
export const subscriptions = onchainTable(
  "subscriptions",
  (p) => ({
    id: p.text().primaryKey(), // `${txHash}:${logIndex}`
    fleetId: p.text().notNull(),
    subscriber: p.text().notNull(),
    plan: p.text().notNull(), // 'FLEET_PRO' | 'SDK_DEVICE'
    deviceCount: p.integer().default(0).notNull(),
    months: p.bigint().notNull(),
    validUntil: p.bigint().notNull(),
    costUsdg: p.bigint().notNull(),
    txHash: p.text().notNull(),
    blockTimestamp: p.bigint().notNull(),
  }),
  (table) => ({
    fleetIdx: index("subscriptions_fleet_idx").on(table.fleetId),
    subscriberIdx: index("subscriptions_subscriber_idx").on(table.subscriber),
  }),
);

// HEPH Operator Fleet Plan Aggregates
export const fleetPlans = onchainTable("fleet_plans", (p) => ({
  id: p.text().primaryKey(), // fleetId lowercase hex
  owner: p.text().notNull(),
  fleetProValidUntil: p.bigint().default(0n).notNull(),
  sdkDevicesCovered: p.integer().default(0).notNull(),
  sdkValidUntil: p.bigint().default(0n).notNull(),
  totalSpentUsdg: p.bigint().default(0n).notNull(),
  updatedAt: p.bigint().notNull(),
}));

// HEPH Surplus Sweeps
export const sweeps = onchainTable(
  "sweeps",
  (p) => ({
    id: p.text().primaryKey(), // `${txHash}:${logIndex}`
    machineId: p.text().notNull(),
    account: p.text().notNull(),
    destination: p.text().notNull(),
    token: p.text().notNull(),
    amount: p.bigint().notNull(),
    reserveThreshold: p.bigint().notNull(),
    txHash: p.text().notNull(),
    blockTimestamp: p.bigint().notNull(),
  }),
  (table) => ({
    machineIdx: index("sweeps_machine_idx").on(table.machineId),
    destinationIdx: index("sweeps_destination_idx").on(table.destination),
  }),
);

// HEPH Paymaster Gas Charges
export const paymasterCharges = onchainTable(
  "paymaster_charges",
  (p) => ({
    id: p.text().primaryKey(), // `${txHash}:${logIndex}`
    account: p.text().notNull(),
    usdgCharged: p.bigint().notNull(),
    actualGasCostWei: p.bigint().notNull(),
    txHash: p.text().notNull(),
    blockNumber: p.bigint().notNull(),
    blockTimestamp: p.bigint().notNull(),
  }),
  (table) => ({
    accountIdx: index("paymaster_charges_account_idx").on(table.account),
  }),
);

// --- Machine Passport (PASS-006) ---

// History of policy/freeze changes (the `machines` table only stores the latest value).
export const machineEvents = onchainTable(
  "machine_events",
  (p) => ({
    id: p.text().primaryKey(), // `${txHash}:${logIndex}`
    machineId: p.text().notNull(),
    kind: p.text().notNull(), // policy_updated | frozen | unfrozen | violation | attestation | signer_updated
    actor: p.text(), // address that triggered it, if any (by)
    maxUsdgOutPerSwap: p.bigint(),
    dailyUsdgOutCap: p.bigint(),
    enabled: p.boolean(),
    detail: p.text(), // evidenceHash / attestationHash / new signer
    txHash: p.text().notNull(),
    blockNumber: p.bigint().notNull(),
    blockTimestamp: p.bigint().notNull(),
  }),
  (table) => ({
    machineIdx: index("machine_events_machine_idx").on(table.machineId, table.blockTimestamp),
  }),
);

// Machine accounts created by HephAccountFactory.
export const machineAccounts = onchainTable("machine_accounts", (p) => ({
  id: p.text().primaryKey(), // lowercase account address
  owner: p.text().notNull(),
  initialSessionKey: p.text().notNull(),
  salt: p.bigint().notNull(),
  createdAt: p.bigint().notNull(),
  createdTx: p.text().notNull(),
}));

// Latest session key per account (SessionKeyUpdated / SessionKeyRevoked).
export const accountSessionKeys = onchainTable("account_session_keys", (p) => ({
  id: p.text().primaryKey(), // lowercase account address
  sessionKey: p.text(),
  validUntil: p.bigint(),
  validAfter: p.bigint(),
  revoked: p.boolean().default(false).notNull(),
  updatedAt: p.bigint().notNull(),
}));

// ERC-8004 metadata (the label is informational only, NOT the basis for determining `isReference`).
export const machineAgents = onchainTable("machine_agents", (p) => ({
  id: p.text().primaryKey(), // machineId
  agentId: p.text().notNull(),
  agentUri: p.text().notNull(),
  registeredAt: p.bigint().notNull(),
}));

// Combined activity on machine accounts: Executed (including decoded USDG transfers).
export const accountActivity = onchainTable(
  "account_activity",
  (p) => ({
    id: p.text().primaryKey(), // `${txHash}:${logIndex}`
    account: p.text().notNull(),
    kind: p.text().notNull(), // usdg_transfer | call
    dest: p.text().notNull(),
    value: p.bigint().notNull(),
    counterparty: p.text(), // transfer recipient when kind = usdg_transfer
    amount: p.bigint(), // USDG amount (6 decimals) when kind = usdg_transfer
    selector: p.text(),
    txHash: p.text().notNull(),
    blockNumber: p.bigint().notNull(),
    blockTimestamp: p.bigint().notNull(),
  }),
  (table) => ({
    accountIdx: index("account_activity_account_idx").on(table.account, table.blockTimestamp),
  }),
);

// --- HEPH v1.5 Sentinel & v1.6 Omnichain / Anamnesis Feeds ---

export const sentinelEvents = onchainTable(
  "sentinel_events",
  (p) => ({
    id: p.text().primaryKey(), // `${txHash}:${logIndex}`
    kind: p.text().notNull(), // machine_frozen | fleet_frozen | machine_guarded | fleet_guarded
    machineId: p.text(),
    operator: p.text(),
    triggeredBy: p.text().notNull(),
    reasonCode: p.text(),
    enabled: p.boolean(),
    txHash: p.text().notNull(),
    blockNumber: p.bigint().notNull(),
    blockTimestamp: p.bigint().notNull(),
  }),
  (table) => ({
    machineIdx: index("sentinel_events_machine_idx").on(table.machineId, table.blockTimestamp),
  }),
);

export const passportBroadcasts = onchainTable(
  "passport_broadcasts",
  (p) => ({
    id: p.text().primaryKey(), // `${txHash}:${logIndex}`
    machineId: p.text().notNull(),
    dstEid: p.integer().notNull(),
    version: p.bigint().notNull(),
    operator: p.text().notNull(),
    smartAccount: p.text().notNull(),
    tier: p.integer().notNull(),
    machineFrozen: p.boolean().notNull(),
    fleetFrozen: p.boolean().notNull(),
    txHash: p.text().notNull(),
    blockNumber: p.bigint().notNull(),
    blockTimestamp: p.bigint().notNull(),
  }),
  (table) => ({
    machineIdx: index("passport_broadcasts_machine_idx").on(table.machineId, table.blockTimestamp),
  }),
);
