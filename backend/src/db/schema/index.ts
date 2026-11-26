import {
  boolean,
  integer,
  jsonb,
  pgSchema,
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
