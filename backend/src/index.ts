import { serve } from "@hono/node-server";
import "dotenv/config";
import app from "./app";
import { closeDatabase, ensureSchemas } from "./db/connection";
import { startQueueWorker, stopQueueWorker } from "./jobs/worker";
import { startMemoryWriterWorker, type MemoryWriterWorkerHandle } from "./memory-writer";
import { loadSettledPaymentNoncesFromDb } from "./services/payment-rails";
import { loadRevokedSessions, requireRevocationList } from "./services/session-revocation";
import { loadSentinelState, requireSentinelState } from "./services/sentinel-state";
import { startOffRouterGuard } from "./services/offrouter/guard";
import { startSimRuntime } from "./services/sim/runtime";
import { retryUntilDone } from "./services/startup";

const port = Number(process.env.PORT ?? 3000);
const hostname = process.env.HOST ?? "0.0.0.0";
const shutdownTimeoutMs = Number(process.env.SHUTDOWN_TIMEOUT_MS ?? 10_000);

// Until the logged-out sessions and the Sentinel holds are read, no session is accepted
// and no payment is authorized.
if (process.env.DATABASE_URL) {
  requireRevocationList();
  requireSentinelState();
}

const server = serve({ fetch: app.fetch, port, hostname }, (info) => {
  console.log(`Server listening on http://${hostname}:${info.port}`);
});

let memoryWorkerHandle: MemoryWriterWorkerHandle | null = null;
let stopSim: (() => void) | null = null;

if (!process.env.DATABASE_URL) {
  console.log("DATABASE_URL is not set. /ready will fail until database is configured.");
} else {
  // Everything below depends on the schema, so a failed attempt is repeated, not given up.
  retryUntilDone("prepare the database schema", ensureSchemas)
    .then(async () => {
      console.log("Database schema ready.");
      await retryUntilDone("read revoked sessions", loadRevokedSessions);
      await retryUntilDone("read Sentinel state", loadSentinelState);
      await loadSettledPaymentNoncesFromDb();
      await startQueueWorker();
      stopSim = await startSimRuntime();
      startOffRouterGuard();
      if (process.env.ENABLE_MEMORY_WRITER !== "false" && process.env.NODE_ENV !== "test") {
        memoryWorkerHandle = startMemoryWriterWorker();
      }
    })
    .catch((error) => {
      console.error(
        "Failed to initialize database & worker:",
        error instanceof Error ? error.message : error,
      );
    });
}

let shuttingDown = false;

async function shutdown(signal: NodeJS.Signals): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}, closing server...`);

  const forceExit = setTimeout(() => {
    console.error("Shutdown timed out; force exiting.");
    process.exit(1);
  }, shutdownTimeoutMs);
  forceExit.unref();

  stopSim?.();

  if (memoryWorkerHandle) {
    try {
      await memoryWorkerHandle.stop();
    } catch (memError) {
      console.error("Failed to stop memory worker:", memError);
    }
  }

  try {
    await stopQueueWorker();
  } catch (workerError) {
    console.error("Failed to stop queue worker:", workerError);
  }

  server.close(async (error) => {
    try {
      await closeDatabase();
    } catch (closeError) {
      console.error("Failed to close database pool:", closeError);
    }

    clearTimeout(forceExit);

    if (error) {
      console.error("Failed to close server:", error);
      process.exit(1);
    }

    console.log("Shutdown complete.");
    process.exit(0);
  });
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
