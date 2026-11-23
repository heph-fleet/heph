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
