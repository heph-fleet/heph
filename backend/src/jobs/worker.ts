import { PgBoss, type Job } from "pg-boss";
import { APP_SCHEMA } from "../db/connection";
import { runBillingQuotaResetCycle, runSurplusSweepCycle } from "../services/keeper";
import { processPassportSyncJob, type PassportSyncJobPayload } from "../services/omnichain-keeper";
import { runSentinelPeriodicCheck } from "../services/sentinel-detector";

export const QUEUE_SURPLUS_SWEEP = "heph_surplus_sweep";
export const QUEUE_BILLING_RESET = "heph_billing_reset";
export const QUEUE_PASSPORT_SYNC = "heph_passport_sync";
export const QUEUE_FLEET_EMAIL_ALERT = "heph_fleet_email_alert";
export const QUEUE_SENTINEL_WATCHDOG = "heph_sentinel_watchdog";

let bossInstance: PgBoss | null = null;
let sentinelWatchdogTimer: NodeJS.Timeout | null = null;

export interface SurplusSweepJobPayload {
  machineId?: string;
  triggeredBy?: string;
}

export interface BillingResetJobPayload {
  month?: string;
}

export interface FleetEmailAlertPayload {
  operator: string;
  machineId?: string;
  eventType:
    | "freeze"
    | "unfreeze"
    | "cap_exceeded"
    | "cap_warning_80"
    | "low_balance"
    | "low_gas"
    | "policy_change";
  title: string;
  details: string;
  txHash?: string;
}

/** The queue keeps polling after an error, so it is only reported. */
export function reportQueueError(error: unknown): void {
  console.error(
    "[Worker] Queue error:",
    error instanceof Error ? error.message : String((error as { message?: unknown })?.message),
  );
}

/**
 * Starts the pg-boss background worker if DATABASE_URL is available.
 */
export async function startQueueWorker(): Promise<PgBoss | null> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    console.log("[Worker] DATABASE_URL is not set; skipping queue worker.");
    return null;
  }

  try {
    const boss = new PgBoss({
      connectionString,
      schema: APP_SCHEMA,
      application_name: "heph-queue-worker",
    });
    // Without a listener, one failed query of the queue would stop the whole backend.
    boss.on("error", reportQueueError);

    await boss.start();
    console.log("[Worker] pg-boss connected and ready to process queue.");

    // Create the queue if it does not exist
    await boss.createQueue(QUEUE_SURPLUS_SWEEP);
    await boss.createQueue(QUEUE_BILLING_RESET);
    await boss.createQueue(QUEUE_PASSPORT_SYNC);
    await boss.createQueue(QUEUE_FLEET_EMAIL_ALERT);
    await boss.createQueue(QUEUE_SENTINEL_WATCHDOG);

    // Register Sentinel autonomous watchdog handler
    await boss.work(QUEUE_SENTINEL_WATCHDOG, { batchSize: 1 }, async () => {
      try {
        await runSentinelPeriodicCheck();
      } catch (err) {
        console.error("[Worker] Error during Sentinel watchdog periodic check:", err);
      }
      return "ok";
    });

    // Register the fleet email alert queue handler (FPRO-002)
    await boss.work<FleetEmailAlertPayload>(
      QUEUE_FLEET_EMAIL_ALERT,
      { batchSize: 10 },
      async (jobs: Job<FleetEmailAlertPayload>[]) => {
        for (const job of jobs) {
          const { operator, eventType, title, details, txHash } = job.data;
          console.log(
            `[Worker] [Email Alert] Event: ${eventType} -> Operator: ${operator} | ${title}: ${details} (tx: ${txHash ?? "none"})`,
          );
        }
        return "ok";
      },
    );

    // Register the surplus sweep queue handler
    await boss.work<SurplusSweepJobPayload>(
      QUEUE_SURPLUS_SWEEP,
      { batchSize: 5 },
      async (jobs: Job<SurplusSweepJobPayload>[]) => {
        for (const job of jobs) {
          const { machineId, triggeredBy } = job.data;
          console.log(
            `[Worker] Processing auto-sweep job for machine: ${machineId ?? "ALL"}, trigger: ${triggeredBy ?? "cron"}`,
          );
          try {
            await runSurplusSweepCycle(machineId);
          } catch (err) {
            console.error("[Worker] Error during auto-sweep cycle:", err);
          }
        }
        return "ok";
      },
    );

    // Register the omnichain passport sync queue handler
    await boss.work<PassportSyncJobPayload>(
      QUEUE_PASSPORT_SYNC,
      { batchSize: 5 },
      async (jobs: Job<PassportSyncJobPayload>[]) => {
        for (const job of jobs) {
          try {
            await processPassportSyncJob(job.data);
          } catch (err) {
            console.error("[Worker] Error during passport sync cycle:", err);
          }
        }
        return "ok";
      },
    );

    // Register the billing quota reset queue handler
    await boss.work<BillingResetJobPayload>(
      QUEUE_BILLING_RESET,
      { batchSize: 1 },
      async (jobs: Job<BillingResetJobPayload>[]) => {
        for (const job of jobs) {
          console.log(
            `[Worker] Resetting operator monthly transaction quota for period: ${job.data.month ?? new Date().toISOString()}`,
          );
          try {
            await runBillingQuotaResetCycle();
          } catch (err) {
            console.error("[Worker] Error during quota reset cycle:", err);
          }
        }
        return "ok";
      },
    );

    // Register the recurring cron schedule when in production/staging daemon mode
    try {
      await boss.schedule(QUEUE_SURPLUS_SWEEP, "*/15 * * * *", { triggeredBy: "cron_schedule" });
      await boss.schedule(QUEUE_BILLING_RESET, "0 0 1 * *", { month: new Date().toISOString() });
    } catch {
      // Schedule is already registered, or skipped in dev environments
    }

    // Start recurring 30-second background watchdog interval for Sentinel (Dev Brief line 45)
    sentinelWatchdogTimer = setInterval(async () => {
      try {
        await runSentinelPeriodicCheck();
      } catch (err) {
        console.error("[Worker] Error in recurring Sentinel watchdog sweep:", err);
      }
    }, 30_000);
    sentinelWatchdogTimer.unref();

    bossInstance = boss;
    return boss;
  } catch (error) {
    console.error(
      "[Worker] Failed to initialize pg-boss worker:",
      error instanceof Error ? error.message : error,
    );
    return null;
  }
}

/**
 * Manually sends an auto-sweep job to the queue.
 */
export async function triggerSurplusSweepJob(
  payload: SurplusSweepJobPayload = {},
): Promise<string | null> {
  if (!bossInstance) return null;
  try {
    return await bossInstance.send(QUEUE_SURPLUS_SWEEP, payload);
  } catch {
    return null;
  }
}

/**
 * Manually queues a passport cross-chain sync job.
 * High priority (priority = 100) is given to kill-switch / freeze propagation.
 */
export async function triggerPassportSyncJob(
  payload: PassportSyncJobPayload,
): Promise<string | null> {
  if (!bossInstance) return null;
  try {
    return await bossInstance.send(QUEUE_PASSPORT_SYNC, payload, {
      priority: payload.isFreezePriority ? 100 : 0,
    });
  } catch {
    return null;
  }
}

/**
 * Manually queues an operator fleet email alert.
 */
export async function triggerFleetEmailAlert(
  payload: FleetEmailAlertPayload,
): Promise<string | null> {
  if (!bossInstance) {
    // In dev or test environments without a persistent queue, log directly
    console.log(
      `[Worker:Direct] [Email Alert] ${payload.eventType} -> Operator: ${payload.operator} | ${payload.title}: ${payload.details}`,
    );
    return "direct_logged";
  }
  try {
    return await bossInstance.send(QUEUE_FLEET_EMAIL_ALERT, payload, {
      priority: payload.eventType === "freeze" ? 100 : 0,
    });
  } catch {
    return null;
  }
}

/**
 * Stops the pg-boss background worker on graceful shutdown.
 */
export async function stopQueueWorker(): Promise<void> {
  if (sentinelWatchdogTimer) {
    clearInterval(sentinelWatchdogTimer);
    sentinelWatchdogTimer = null;
  }
  if (bossInstance) {
    console.log("[Worker] Stopping pg-boss queue worker...");
    await bossInstance.stop({ timeout: 5000 });
    bossInstance = null;
  }
}
