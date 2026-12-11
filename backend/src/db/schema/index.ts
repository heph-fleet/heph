import {
  boolean,
  integer,
  jsonb,
  numeric,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export const appSchema = pgSchema("app");

/**
 * app.fleet_subscriptions
 * Stores the subscription status of HEPH fleet operators (Free, Pro, Enterprise).
 */
export const fleetSubscriptions = appSchema.table("fleet_subscriptions", {
  operator: text("operator").primaryKey(), // normalized lowercase address
  plan: text("plan").notNull().default("free"), // 'free' | 'pro' | 'enterprise'
  maxMachines: integer("max_machines").notNull().default(5),
  monthlyQuotaUsdg: text("monthly_quota_usdg").notNull().default("100.00"),
  features: jsonb("features").notNull().$type<string[]>(),
  renewsAt: timestamp("renews_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

/**
 * app.facilitator_settlements
 * Stores the persistent settlement log of autonomous x402 machine payments (EIP-3009 / ERC-4337).
 */
export const facilitatorSettlements = appSchema.table(
  "facilitator_settlements",
  {
    id: text("id").primaryKey(), // `${machineId}:${nonce}`
    machineId: text("machine_id").notNull(),
    nonce: text("nonce").notNull(),
    recipient: text("recipient").notNull(),
    amount: text("amount").notNull(),
    rail: text("rail").notNull(), // 'eip3009' | 'erc4337-paymaster'
    txHash: text("tx_hash"),
    status: text("status").notNull().default("settled"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    machineNonceIdx: uniqueIndex("settlements_machine_nonce_idx").on(table.machineId, table.nonce),
  }),
);

/**
 * app.fleet_settings
 * Stores notification preferences, email, and guardians for fleet operators (FPRO-002).
 */
export const fleetSettings = appSchema.table("fleet_settings", {
  operator: text("operator").primaryKey(), // normalized lowercase address
  email: text("email"),
  emailVerified: boolean("email_verified").notNull().default(false),
  verificationToken: text("verification_token"),
  notifyFreeze: boolean("notify_freeze").notNull().default(true),
  notifyCapExceeded: boolean("notify_cap_exceeded").notNull().default(true),
  notifyCapWarning80: boolean("notify_cap_warning_80").notNull().default(true),
  notifyLowBalance: boolean("notify_low_balance").notNull().default(true),
  lowBalanceThresholdUsdg: text("low_balance_threshold_usdg").notNull().default("10.00"),
  notifyLowGas: boolean("notify_low_gas").notNull().default(true),
  notifySweepSuccess: boolean("notify_sweep_success").notNull().default(false),
  notifyPolicyChange: boolean("notify_policy_change").notNull().default(true),
  guardians: jsonb("guardians").notNull().$type<string[]>().default([]),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export type FleetSubscription = typeof fleetSubscriptions.$inferSelect;
export type NewFleetSubscription = typeof fleetSubscriptions.$inferInsert;
export type FacilitatorSettlement = typeof facilitatorSettlements.$inferSelect;
export type NewFacilitatorSettlement = typeof facilitatorSettlements.$inferInsert;
export type FleetSettings = typeof fleetSettings.$inferSelect;
export type NewFleetSettings = typeof fleetSettings.$inferInsert;

/**
 * app.sentinel_rules
 * Stores per-machine configuration for autonomous kill-switch rules (Sentinel HEPH v1.5).
 */
export const sentinelRules = appSchema.table("sentinel_rules", {
  id: text("id").primaryKey(), // `${machineId}:${ruleCode}`
  machineId: text("machine_id").notNull(),
  operator: text("operator").notNull(),
  ruleCode: text("rule_code").notNull(), // 'RATE_SPIKE' | 'REPEATED_REJECTS' | 'NEW_COUNTERPARTY' | 'CAP_VELOCITY' | 'OFF_HOURS'
  enabled: boolean("enabled").notNull().default(true),
  mode: text("mode").notNull().default("freeze"), // 'freeze' | 'alert_only' | 'disabled'
  threshold: jsonb("threshold").notNull().$type<Record<string, unknown>>().default({}),
  cooldownUntil: timestamp("cooldown_until", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

/**
 * app.sentinel_logs
 * Stores evaluation audit trails, alerts, fast-path holds, and on-chain freeze actions.
 */
export const sentinelLogs = appSchema.table("sentinel_logs", {
  id: text("id").primaryKey(), // uuid or `${timestamp}_${machineId}`
  machineId: text("machine_id").notNull(),
  operator: text("operator").notNull(),
  ruleCode: text("rule_code").notNull(),
  actionTaken: text("action_taken").notNull(), // 'freeze' | 'hold' | 'alert' | 'cooldown_skipped' | 'unfreeze'
  details: text("details").notNull(),
  evidencePayload: jsonb("evidence_payload").notNull().$type<Record<string, unknown>>().default({}),
  txHash: text("tx_hash"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export type SentinelRule = typeof sentinelRules.$inferSelect;
export type NewSentinelRule = typeof sentinelRules.$inferInsert;
export type SentinelLog = typeof sentinelLogs.$inferSelect;
export type NewSentinelLog = typeof sentinelLogs.$inferInsert;

/**
 * app.partner_submissions
 * Stores Testing Partner Campaign submissions (/partners).
 */
export const partnerSubmissions = appSchema.table(
  "partner_submissions",
  {
    id: integer("id").primaryKey(),
    submissionNumber: text("submission_number").notNull().unique(),
    projectName: text("project_name").notNull(),
    category: text("category").notNull(),
    hardwareOrSimulator: text("hardware_or_simulator").notNull(),
    machineId: text("machine_id").notNull(),
    txHashFreeze: text("tx_hash_freeze").notNull(),
    txHashUnfreeze: text("tx_hash_unfreeze").notNull(),
    txHashPaymentPre: text("tx_hash_payment_pre").notNull(),
    txHashPaymentPost: text("tx_hash_payment_post").notNull(),
    videoUrl: text("video_url").notNull(),
    payoutWallet: text("payout_wallet").notNull(),
    contact: text("contact").notNull(),
    showPublic: boolean("show_public").notNull().default(false),
    agreedRules: boolean("agreed_rules").notNull().default(true),
    tempCode: text("temp_code").notNull(),
    status: text("status").notNull().default("received"),
    autoCheckPassed: boolean("auto_check_passed").notNull().default(false),
    autoCheckDetails: jsonb("auto_check_details")
      .notNull()
      .$type<Record<string, unknown>>()
      .default({}),
    rejectionReason: text("rejection_reason"),
    rewardAmountUsdg: text("reward_amount_usdg").notNull().default("0"),
    payoutTxHash: text("payout_tx_hash"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }).defaultNow().notNull(),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    paidAt: timestamp("paid_at", { withTimezone: true }),
  },
  (table) => ({
    machineIdx: uniqueIndex("partner_machine_idx").on(table.machineId),
    freezeIdx: uniqueIndex("partner_tx_freeze_idx").on(table.txHashFreeze),
    unfreezeIdx: uniqueIndex("partner_tx_unfreeze_idx").on(table.txHashUnfreeze),
    payPreIdx: uniqueIndex("partner_tx_pay_pre_idx").on(table.txHashPaymentPre),
    payPostIdx: uniqueIndex("partner_tx_pay_post_idx").on(table.txHashPaymentPost),
  }),
);

/**
 * app.partner_temp_codes
 * Stores temporary 2-hour codes generated via "Start recording".
 */
export const partnerTempCodes = appSchema.table("partner_temp_codes", {
  code: text("code").primaryKey(),
  wallet: text("wallet").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  used: boolean("used").notNull().default(false),
});

/**
 * app.partner_notify_subscribers
 * Stores email addresses registered via "Notify me".
 */
export const partnerNotifySubscribers = appSchema.table("partner_notify_subscribers", {
  id: integer("id").primaryKey(),
  email: text("email").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export type PartnerSubmission = typeof partnerSubmissions.$inferSelect;
export type NewPartnerSubmission = typeof partnerSubmissions.$inferInsert;
export type PartnerTempCode = typeof partnerTempCodes.$inferSelect;
export type NewPartnerTempCode = typeof partnerTempCodes.$inferInsert;
export type PartnerNotifySubscriber = typeof partnerNotifySubscribers.$inferSelect;
export type NewPartnerNotifySubscriber = typeof partnerNotifySubscribers.$inferInsert;

/**
 * app.memory_records (STRICT APPEND-ONLY — Anamnesis v1.6)
 * Only INSERT and SELECT are permitted at DB trigger/role level.
 * Mutable payload/salt data (for crypto-shredding) and epoch assignments live in separate tables.
 */
export const memoryRecords = appSchema.table(
  "memory_records",
  {
    id: text("id").primaryKey(), // `${machineId}:${seq}`
    version: integer("version").notNull().default(1),
    machineId: text("machine_id").notNull(),
    seq: integer("seq").notNull(),
    prevHash: text("prev_hash").notNull(),
    recordHash: text("record_hash").notNull(),
    timestamp: integer("timestamp").notNull(),
    type: integer("type").notNull(),
    typeName: text("type_name").notNull(),
    evidence: integer("evidence").notNull().default(1),
    sourceRef: text("source_ref").notNull(),
    payloadHash: text("payload_hash").notNull(),
    summary: text("summary").notNull(),
    txHash: text("tx_hash"),
    logIndex: integer("log_index"),
    blockNumber: integer("block_number"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    machineSeqIdx: uniqueIndex("memory_records_machine_seq_idx").on(table.machineId, table.seq),
    machineSourceRefIdx: uniqueIndex("memory_records_machine_source_ref_idx").on(
      table.machineId,
      table.sourceRef,
    ),
  }),
);

/**
 * app.memory_salts
 * Stores canonical off-chain payload and 32-byte salt per record; cleared upon crypto-shredding.
 */
export const memorySalts = appSchema.table("memory_salts", {
  recordId: text("record_id").primaryKey(), // `${machineId}:${seq}`
  canonicalPayload: text("canonical_payload"),
  salt: text("salt"),
  isPublic: boolean("is_public").notNull().default(true),
  shredded: boolean("shredded").notNull().default(false),
  shreddedAt: timestamp("shredded_at", { withTimezone: true }),
});

/**
 * app.memory_epochs
 * Stores anchored Merkle epoch roots, transaction proofs, gas costs, and finality progression.
 */
export const memoryEpochs = appSchema.table("memory_epochs", {
  epoch: integer("epoch").primaryKey(),
  root: text("root").notNull(),
  prevRoot: text("prev_root").notNull(),
  machineCount: integer("machine_count").notNull(),
  recordCount: integer("record_count").notNull(),
  urgent: boolean("urgent").notNull().default(false),
  status: text("status").notNull().default("Recorded"), // 'Recorded' | 'Anchored' | 'Posted to Ethereum' | 'Final' | 'Failed'
  txHash: text("tx_hash"),
  blockNumber: integer("block_number"),
  gasUsed: text("gas_used"),
  gasCostUsd: text("gas_cost_usd"),
  anchoredAt: timestamp("anchored_at", { withTimezone: true }),
  l1PostedAt: timestamp("l1_posted_at", { withTimezone: true }),
  finalizedAt: timestamp("finalized_at", { withTimezone: true }),
  retryCount: integer("retry_count").notNull().default(0),
  lastError: text("last_error"),
  archiveCid: text("archive_cid"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

/**
 * app.memory_machine_epochs
 * Maps each anchored epoch to per-machine sequence ranges and precomputed Merkle proofs.
 */
export const memoryMachineEpochs = appSchema.table("memory_machine_epochs", {
  id: text("id").primaryKey(), // `${epoch}:${machineId}`
  epoch: integer("epoch").notNull(),
  machineId: text("machine_id").notNull(),
  fromSeq: integer("from_seq").notNull(),
  toSeq: integer("to_seq").notNull(),
  machineRoot: text("machine_root").notNull(),
  lastRecordHash: text("last_record_hash").notNull(),
  machineProof: jsonb("machine_proof").notNull().$type<string[]>(),
  recordProofs: jsonb("record_proofs").notNull().$type<Record<string, string[]>>(),
});

/**
 * app.memory_outbox
 * Durable staging queue for off-chain Facilitator rejections and Sentinel decisions.
 */
export const memoryOutbox = appSchema.table(
  "memory_outbox",
  {
    id: text("id").primaryKey(),
    machineId: text("machine_id").notNull(),
    eventType: integer("event_type").notNull(),
    eventName: text("event_name").notNull(),
    sourceRef: text("source_ref").notNull(),
    eventTimestamp: integer("event_timestamp").notNull(),
    payload: jsonb("payload").notNull().$type<Record<string, unknown>>(),
    summary: text("summary").notNull(),
    txHash: text("tx_hash"),
    processedAt: timestamp("processed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    outboxSourceRefIdx: uniqueIndex("memory_outbox_source_ref_idx").on(table.sourceRef),
  }),
);

/**
 * app.memory_writer_cursors
 * Checkpoints the last processed chain block/timestamp for crash-safe Memory Writer recovery (A14).
 */
export const memoryWriterCursors = appSchema.table("memory_writer_cursors", {
  cursorKey: text("cursor_key").primaryKey(),
  blockNumber: integer("block_number").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

/** Histor (v1.7) witness keys. Partial unique index (one active key) lives in the DDL. */
export const historWitnessKeys = appSchema.table("histor_witness_keys", {
  id: text("id").primaryKey(),
  machineId: text("machine_id").notNull(),
  witnessAddress: text("witness_address").notNull(),
  status: text("status").notNull().default("active"),
  registeredTx: text("registered_tx").notNull(),
  registeredBlock: integer("registered_block"),
  registeredAt: integer("registered_at").notNull(),
  revokedTx: text("revoked_tx"),
  revokedAt: integer("revoked_at"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const historWitnessState = appSchema.table("histor_witness_state", {
  machineId: text("machine_id").primaryKey(),
  lastWitnessSeq: integer("last_witness_seq").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export type MemoryRecordRow = typeof memoryRecords.$inferSelect;
export type MemorySaltRow = typeof memorySalts.$inferSelect;
export type MemoryEpochRow = typeof memoryEpochs.$inferSelect;
export type MemoryMachineEpochRow = typeof memoryMachineEpochs.$inferSelect;
export type MemoryOutboxRow = typeof memoryOutbox.$inferSelect;

/**
 * app.sim_actions
 * Actions of the public simulator, used for its limits and transaction feed.
 */
export const simActions = appSchema.table("sim_actions", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  kind: text("kind").notNull(),
  status: text("status").notNull(),
  amountUsdg: numeric("amount_usdg", { precision: 30, scale: 0 }).default("0").notNull(),
  gasWei: numeric("gas_wei", { precision: 30, scale: 0 }).default("0").notNull(),
  txHash: text("tx_hash"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

/**
 * app.sentinel_holds
 * Machines Sentinel is holding until the operator reviews them.
 */
export const sentinelHolds = appSchema.table("sentinel_holds", {
  machineId: text("machine_id").primaryKey(),
  operator: text("operator").notNull(),
  reasonCode: text("reason_code").notNull(),
  details: text("details").notNull(),
  heldAt: timestamp("held_at", { withTimezone: true }).defaultNow().notNull(),
});

/**
 * app.sentinel_opt_ins
 * Operator opt-ins made through the API, per machine or per fleet.
 */
export const sentinelOptIns = appSchema.table(
  "sentinel_opt_ins",
  {
    scope: text("scope").notNull(),
    subject: text("subject").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.scope, table.subject] })],
);

/**
 * app.revoked_sessions
 * Hashes of logged-out session tokens, kept until the token would have expired.
 */
export const revokedSessions = appSchema.table("revoked_sessions", {
  tokenHash: text("token_hash").primaryKey(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }).defaultNow().notNull(),
});
