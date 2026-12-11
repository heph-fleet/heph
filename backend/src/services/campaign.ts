import { createPublicClient, http, verifyMessage, type Address, type Hash, type Hex } from "viem";
import { getActiveChain, defaultChain } from "@heph/shared/chains";
import { findContractAddress, machineRegistryAbi } from "@heph/shared/contracts";
import { pool } from "../db/connection";
import { consumeSiweNonce } from "../lib/siwe";
import { createRateLimiter } from "./rate-limit";
import { assertUsdgPayout, PayoutError } from "./payout-verification";

const APP_SCHEMA = process.env.DATABASE_SCHEMA ?? "app";

// Campaign Timestamps (SSOT)
export const CAMPAIGN_OPENS_AT = process.env.CAMPAIGN_OPENS_AT ?? "2026-11-21T00:00:00Z";
export const CAMPAIGN_CLOSES_AT = process.env.CAMPAIGN_CLOSES_AT ?? "2026-11-25T23:59:00Z";
export const EXTEND_REAL_MACHINE_UNTIL = process.env.EXTEND_REAL_MACHINE_UNTIL ?? "";

// Tier Slot Allocations
export const TIER_CONFIG = {
  real_machine: {
    totalSlots: 3,
    rewardUsdg: "100.00",
    maxWaitingList: 10,
  },
  passport: {
    totalSlots: 20,
    rewardUsdg: "25.00",
    maxWaitingList: 10,
  },
} as const;

export type CampaignTier = keyof typeof TIER_CONFIG;

// Known Tim/Internal Wallets that are barred from claiming participant rewards
export function getReservedOperators(): Set<string> {
  const allowTeamTesting = process.env.ALLOW_TEAM_SUBMISSION_TEST === "true";
  const reserved = new Set([
    "0x2222222222222222222222222222222222222222",
    "0x1111111111111111111111111111111111111111",
    "0x0000000000000000000000000000000000000000",
  ]);
  if (!allowTeamTesting) {
    reserved.add("0x911bf0fd05a53ec2d06952ee2fca8b17cbea3bad");
  }
  return reserved;
}

// Anti-Sybil Rate Limiter: 3 submissions per IP per hour
const ipLimiter = createRateLimiter({
  limit: 3,
  windowMs: 60 * 60 * 1000,
});

export interface CampaignStatusResult {
  status: "open" | "upcoming" | "closed" | "extended";
  opensAt: string;
  closesAt: string;
  extendedUntil: string | null;
  serverTime: string;
  slots: {
    real_machine: {
      total: number;
      claimed: number;
      remaining: number;
      waitingList: number;
      isFull: boolean;
    };
    passport: {
      total: number;
      claimed: number;
      remaining: number;
      waitingList: number;
      isFull: boolean;
    };
  };
}

export interface CampaignSubmitPayload {
  tier: CampaignTier;
  machineId: Hash;
  operatorWallet: Address;
  payoutWallet?: Address;
  name: string;
  email: string;
  xHandle: string;
  videoUrl?: string;
  machineType?: string;
  machineDescription?: string;
  showPublic?: boolean;
  signature: Hex;
  message: string;
  nonce: string;
  honeypot?: string;
  clientRenderedAt?: number;
}

/**
 * Calculates current campaign status, slot counts, and waiting lists from DB.
 */
export async function getCampaignStatus(): Promise<CampaignStatusResult> {
  const now = new Date();
  const opensAtDate = new Date(CAMPAIGN_OPENS_AT);
  const closesAtDate = new Date(CAMPAIGN_CLOSES_AT);
  const extendedDate = EXTEND_REAL_MACHINE_UNTIL ? new Date(EXTEND_REAL_MACHINE_UNTIL) : null;

  let status: "open" | "upcoming" | "closed" | "extended" = "open";

  if (now < opensAtDate) {
    status = "upcoming";
  } else if (now > closesAtDate) {
    if (extendedDate && now <= extendedDate) {
      status = "extended";
    } else {
      status = "closed";
    }
  }

  const counts: Record<string, number> = {
    real_machine: 0,
    passport: 0,
  };

  try {
    // Count approved and pending entries per tier
    const { rows } = await pool.query<{ tier: string; status: string; count: string }>(`
      select tier, status, count(*)::text as count
        from "${APP_SCHEMA}".campaign_submissions
       where status in ('pending', 'approved', 'paid')
       group by tier, status
    `);

    for (const row of rows) {
      if (counts[row.tier] !== undefined) {
        counts[row.tier] += parseInt(row.count, 10);
      }
    }
  } catch (dbErr) {
    // If table doesn't exist yet (e.g. pre-migration or offline test), use 0 claimed defaults
  }

  const computeSlots = (tier: CampaignTier) => {
    const config = TIER_CONFIG[tier];
    const claimed = counts[tier] ?? 0;
    const remaining = Math.max(0, config.totalSlots - claimed);
    const waitingList = Math.max(0, claimed - config.totalSlots);
    const isFull = claimed >= config.totalSlots + config.maxWaitingList;
    return {
      total: config.totalSlots,
      claimed,
      remaining,
      waitingList,
      isFull,
    };
  };

  return {
    status,
    opensAt: CAMPAIGN_OPENS_AT,
    closesAt: CAMPAIGN_CLOSES_AT,
    extendedUntil: EXTEND_REAL_MACHINE_UNTIL || null,
    serverTime: now.toISOString(),
    slots: {
      real_machine: computeSlots("real_machine"),
      passport: computeSlots("passport"),
    },
  };
}

/**
 * Validates onchain machine registration and operator authenticity on Robinhood Chain Mainnet.
 */
async function verifyOnchainMachine(
  machineId: Hash,
  operatorWallet: Address,
): Promise<{ registeredAt: number }> {
  // Allow test mocking when MOCK_ONCHAIN_CAMPAIGN is explicitly set in testing scripts
  if (process.env.MOCK_ONCHAIN_CAMPAIGN === "true") {
    if (machineId === "0x0000000000000000000000000000000000000000000000000000000000000001") {
      const error: any = new Error(
        "Machine is not registered in MachineRegistry on Robinhood Chain",
      );
      error.code = "MACHINE_NOT_FOUND";
      error.status = 400;
      throw error;
    }
    const validOperator = (
      process.env.MOCK_VALID_OPERATOR || "0x5f1d9b02222b3aa48ec81aeb32bf4109ee7f4175"
    ).toLowerCase();
    if (operatorWallet.toLowerCase() !== validOperator) {
      const error: any = new Error(
        "Connected wallet is not the registered operator of this machine",
      );
      error.code = "NOT_OPERATOR";
      error.status = 400;
      throw error;
    }
    if (machineId === "0x1111111111111111111111111111111111111111111111111111111111111111") {
      return {
        registeredAt: Math.floor(new Date("2026-11-20T12:00:00Z").getTime() / 1000), // Pre-campaign
      };
    }
    return {
      registeredAt: Math.floor(new Date("2026-11-21T02:00:00Z").getTime() / 1000), // Active campaign
    };
  }
  const activeChain = getActiveChain();
  const chainId = activeChain.id;
  const registryAddr = findContractAddress(chainId, "MachineRegistry");

  if (!registryAddr) {
    throw new Error(`MachineRegistry contract address not configured for chain ${chainId}`);
  }

  const rpcUrl = process.env.RPC_URL ?? "https://rpc.mainnet.chain.robinhood.com";
  const client = createPublicClient({
    chain: activeChain,
    transport: http(rpcUrl, { timeout: 10_000, retryCount: 2 }),
  });

  let machine: any;
  try {
    machine = (await client.readContract({
      address: registryAddr,
      abi: machineRegistryAbi,
      functionName: "getMachine",
      args: [machineId],
    })) as any;
  } catch {
    const error: any = new Error("Machine is not registered in MachineRegistry on Robinhood Chain");
    error.code = "MACHINE_NOT_FOUND";
    error.status = 400;
    throw error;
  }

  if (
    !machine ||
    !machine.operator ||
    machine.operator === "0x0000000000000000000000000000000000000000"
  ) {
    const error: any = new Error("Machine is not registered in MachineRegistry on Robinhood Chain");
    error.code = "MACHINE_NOT_FOUND";
    throw error;
  }

  if (machine.operator.toLowerCase() !== operatorWallet.toLowerCase()) {
    const error: any = new Error("Connected wallet is not the registered operator of this machine");
    error.code = "NOT_OPERATOR";
    throw error;
  }

  return {
    registeredAt: Number(machine.registeredAt),
  };
}

/**
 * Processes a campaign submission end-to-end with strict anti-sybil checks.
 */
export async function submitCampaignEntry(
  payload: CampaignSubmitPayload,
  clientIp = "127.0.0.1",
): Promise<{ id: number; queuePosition: number; message: string }> {
  // 1. Rate Limiting Check
  const rateCheck = ipLimiter.hit(clientIp);
  if (!rateCheck.ok) {
    const err: any = new Error(
      `Too many submissions from this IP. Please try again in ${rateCheck.retryAfterSec} seconds.`,
    );
    err.code = "RATE_LIMITED";
    err.status = 429;
    throw err;
  }

  // 1b. Invisible Honeypot & Human-Time Anti-Bot Protection
  if (payload.honeypot && payload.honeypot.trim().length > 0) {
    const err: any = new Error("Automated bot submission detected via honeypot trap.");
    err.code = "BOT_DETECTED";
    err.status = 400;
    throw err;
  }

  if (payload.clientRenderedAt && process.env.NODE_ENV === "production") {
    const elapsedMs = Date.now() - payload.clientRenderedAt;
    if (elapsedMs > 0 && elapsedMs < 2500) {
      const err: any = new Error("Submission submitted too quickly. Please review your entry.");
      err.code = "BOT_DETECTED";
      err.status = 400;
      throw err;
    }
  }

  // 2. Validate Tier
  if (!TIER_CONFIG[payload.tier]) {
    const err: any = new Error("Invalid campaign tier selected");
    err.code = "INVALID_TIER";
    err.status = 400;
    throw err;
  }

  // 3. Campaign Open / Close Timing Enforcement
  const now = new Date();
  const opensAt = new Date(CAMPAIGN_OPENS_AT);
  const closesAt = new Date(CAMPAIGN_CLOSES_AT);
  const extendedUntil = EXTEND_REAL_MACHINE_UNTIL ? new Date(EXTEND_REAL_MACHINE_UNTIL) : null;

  const allowPreLaunch =
    process.env.ALLOW_PRE_LAUNCH_SUBMISSIONS === "true" || process.env.NODE_ENV !== "production";

  if (!allowPreLaunch && now < opensAt) {
    const err: any = new Error("Campaign has not opened yet. Submissions open on Nov 21, 2026.");
    err.code = "CAMPAIGN_NOT_OPEN";
    err.status = 400;
    throw err;
  }

  const isClosed =
    payload.tier === "real_machine" && extendedUntil ? now > extendedUntil : now > closesAt;

  if (process.env.TEST_CAMPAIGN_CLOSED === "true" || (!allowPreLaunch && isClosed)) {
    const err: any = new Error("Campaign is closed. No further submissions accepted.");
    err.code = "CAMPAIGN_CLOSED";
    err.status = 400;
    throw err;
  }

  // 4. Input Fields Validation
  if (!payload.machineId || !/^0x[0-9a-fA-F]{64}$/.test(payload.machineId)) {
    const err: any = new Error("Valid 32-byte Machine ID (hex) is required");
    err.code = "INVALID_MACHINE_ID";
    err.status = 400;
    throw err;
  }

  if (!payload.operatorWallet || !/^0x[0-9a-fA-F]{40}$/.test(payload.operatorWallet)) {
    const err: any = new Error("Valid EVM Operator address is required");
    err.code = "INVALID_OPERATOR_WALLET";
    err.status = 400;
    throw err;
  }

  const payoutWallet = payload.payoutWallet ?? payload.operatorWallet;
  if (!/^0x[0-9a-fA-F]{40}$/.test(payoutWallet)) {
    const err: any = new Error("Valid EVM payout wallet address is required");
    err.code = "INVALID_PAYOUT_WALLET";
    err.status = 400;
    throw err;
  }

  const name = payload.name?.trim();
  if (!name || name.length < 2 || name.length > 80) {
    const err: any = new Error("Name must be between 2 and 80 characters");
    err.code = "INVALID_NAME";
    err.status = 400;
    throw err;
  }

  const email = payload.email?.trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    const err: any = new Error("Valid email address is required");
    err.code = "INVALID_EMAIL";
    err.status = 400;
    throw err;
  }

  let xHandle = payload.xHandle?.trim() ?? "";
  if (!xHandle.startsWith("@")) xHandle = `@${xHandle}`;
  if (xHandle.length < 2 || !/^@[A-Za-z0-9_]{1,20}$/.test(xHandle)) {
    const err: any = new Error("Valid X handle (@username) is required");
    err.code = "INVALID_X_HANDLE";
    err.status = 400;
    throw err;
  }

  if (payload.tier === "real_machine") {
    if (
      !payload.videoUrl ||
      !/^(https?:\/\/)?(www\.)?(x\.com|twitter\.com)\//.test(payload.videoUrl)
    ) {
      const err: any = new Error(
        "A valid X.com video post URL is required for the $100 Real Machine tier",
      );
      err.code = "VIDEO_REQUIRED";
      err.status = 400;
      throw err;
    }
    if (!payload.machineType) {
      const err: any = new Error(
        "Machine type (robot, drone, charger, etc.) is required for the Real Machine tier",
      );
      err.code = "MACHINE_TYPE_REQUIRED";
      err.status = 400;
      throw err;
    }
  }

  // 5. Reserved Operator Check
  const reservedOperators = getReservedOperators();
  if (reservedOperators.has(payload.operatorWallet.toLowerCase())) {
    const err: any = new Error(
      "This operator wallet is reserved for core HEPH infrastructure and cannot submit",
    );
    err.code = "RESERVED_OPERATOR";
    err.status = 403;
    throw err;
  }

  // 6. SIWE Cryptographic Signature & Nonce Verification
  if (!payload.nonce || !consumeSiweNonce(payload.nonce)) {
    const err: any = new Error("Invalid or expired signing nonce. Please try again.");
    err.code = "INVALID_NONCE";
    err.status = 400;
    throw err;
  }

  if (!payload.message || !payload.signature) {
    const err: any = new Error("SIWE message and signature are required");
    err.code = "SIGNATURE_REQUIRED";
    err.status = 400;
    throw err;
  }

  // Ensure the SIWE statement binds to this campaign and machineId
  if (
    !payload.message.includes("heph-passport-2026-11") ||
    !payload.message.toLowerCase().includes(payload.machineId.toLowerCase())
  ) {
    const err: any = new Error("SIWE message must specify the HEPH campaign and machine ID");
    err.code = "INVALID_SIWE_STATEMENT";
    err.status = 400;
    throw err;
  }

  const isSigValid = await verifyMessage({
    address: payload.operatorWallet,
    message: payload.message,
    signature: payload.signature,
  });

  if (!isSigValid) {
    const err: any = new Error("Cryptographic signature verification failed for operator wallet");
    err.code = "INVALID_SIGNATURE";
    err.status = 400;
    throw err;
  }

  // 7. On-Chain Registry Verification (Robinhood Chain Mainnet)
  const onchainData = await verifyOnchainMachine(payload.machineId, payload.operatorWallet);

  // 8. Registration Timestamp Check (Must be >= campaign opening time)
  const opensAtUnix = Math.floor(new Date(CAMPAIGN_OPENS_AT).getTime() / 1000);
  const allowPreReg =
    process.env.ALLOW_PRE_CAMPAIGN_REGISTRATION === "true" ||
    (process.env.NODE_ENV !== "production" && process.env.TEST_ENFORCE_REGISTERED_TIME !== "true");

  if (!allowPreReg && onchainData.registeredAt < opensAtUnix) {
    const err: any = new Error(
      "This machine was registered before the campaign opened. Only new registrations qualify.",
    );
    err.code = "REGISTERED_BEFORE_CAMPAIGN";
    err.status = 400;
    throw err;
  }

  // 9. Anti-Duplication Database Check
  const dupCheckQuery = `
    select id, machine_id, operator_wallet, email, x_handle, payout_wallet
      from "${APP_SCHEMA}".campaign_submissions
     where lower(machine_id) = lower($1)
        or lower(operator_wallet) = lower($2)
        or lower(email) = lower($3)
        or lower(x_handle) = lower($4)
        or lower(payout_wallet) = lower($5)
     limit 1
  `;
  const dupResult = await pool.query(dupCheckQuery, [
    payload.machineId,
    payload.operatorWallet,
    email,
    xHandle,
    payoutWallet,
  ]);

  if (dupResult.rowCount && dupResult.rowCount > 0) {
    const existing = dupResult.rows[0];
    let conflictField = "entry";
    if (existing.machine_id?.toLowerCase() === payload.machineId.toLowerCase())
      conflictField = "Machine ID";
    else if (existing.operator_wallet?.toLowerCase() === payload.operatorWallet.toLowerCase())
      conflictField = "Operator Wallet";
    else if (existing.email?.toLowerCase() === email) conflictField = "Email";
    else if (existing.x_handle?.toLowerCase() === xHandle.toLowerCase()) conflictField = "X Handle";
    else if (existing.payout_wallet?.toLowerCase() === payoutWallet.toLowerCase())
      conflictField = "Payout Wallet";

    const err: any = new Error(
      `A submission with this ${conflictField} has already been registered (1 entry per participant).`,
    );
    err.code = "DUPLICATE_ENTRY";
    err.status = 409;
    throw err;
  }

  // 10. Check Tier Capacity & Waiting List
  const statusSummary = await getCampaignStatus();
  const tierSlot = statusSummary.slots[payload.tier];

  if (tierSlot.isFull) {
    const err: any = new Error(
      `The ${payload.tier === "real_machine" ? "$100 Real Machine" : "$25 Passport"} tier and waiting list are completely full.`,
    );
    err.code = "TIER_FULL";
    err.status = 400;
    throw err;
  }

  // 11. Student Email Detection
  const isStudent = /\.(edu|ac\.id|edu\.[a-z]{2})$/i.test(email);

  // 12. Calculate Queue Position
  const queuePosQuery = `
    select count(*) as count
      from "${APP_SCHEMA}".campaign_submissions
     where tier = $1 and status in ('pending', 'approved', 'paid')
  `;
  const queueResult = await pool.query<{ count: string }>(queuePosQuery, [payload.tier]);
  const currentCount = parseInt(queueResult.rows[0]?.count ?? "0", 10);
  const queuePosition = currentCount + 1;

  // 13. Insert Submission into Database
  const insertQuery = `
    insert into "${APP_SCHEMA}".campaign_submissions (
      tier, machine_id, operator_wallet, payout_wallet,
      name, email, is_student, x_handle, video_url,
      machine_type, machine_description, show_public,
      status, queue_position, submitted_at
    ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'pending', $13, now())
    returning id
  `;

  const insertResult = await pool.query<{ id: number }>(insertQuery, [
    payload.tier,
    payload.machineId.toLowerCase(),
    payload.operatorWallet.toLowerCase(),
    payoutWallet.toLowerCase(),
    name,
    email,
    isStudent,
    xHandle,
    payload.videoUrl ?? null,
    payload.machineType ?? null,
    payload.machineDescription ?? null,
    Boolean(payload.showPublic),
    queuePosition,
  ]);

  const submissionId = insertResult.rows[0].id;

  const rewardLabel = payload.tier === "real_machine" ? "$100" : "$25";
  const message = `Submission received. You are #${queuePosition} in the ${rewardLabel} queue. We will review it within 48 hours.`;

  return {
    id: submissionId,
    queuePosition,
    message,
  };
}

/**
 * Returns approved community machines for display in the public grid.
 */
export async function getCommunityMachines(): Promise<
  Array<{
    machineId: string;
    tier: string;
    machineType: string | null;
    xHandle: string | null;
    reviewedAt: string;
  }>
> {
  try {
    const query = `
      select machine_id as "machineId", tier, machine_type as "machineType",
             x_handle as "xHandle", reviewed_at as "reviewedAt"
        from "${APP_SCHEMA}".campaign_submissions
       where status in ('approved', 'paid')
         and show_public = true
       order by coalesce(reviewed_at, submitted_at) desc
       limit 50
    `;
    const { rows } = await pool.query(query);
    return rows;
  } catch {
    return [];
  }
}

function maskEmail(email: string): string {
  if (!email || !email.includes("@")) return "***@***";
  const [local, domain] = email.split("@");
  if (local.length <= 2) return `${local[0]}***@${domain}`;
  return `${local.slice(0, 2)}***${local.slice(-1)}@${domain}`;
}

function computeRisks(row: any): string[] {
  const risks: string[] = [];
  if (row.is_student) {
    risks.push("🎓 student");
  }
  const email = (row.email || "").toLowerCase();
  const disposableDomains = [
    "mailinator.com",
    "tempmail.com",
    "10minutemail.com",
    "guerrillamail.com",
    "sharklasers.com",
    "throwawaymail.com",
    "yopmail.com",
    "temp-mail.org",
  ];
  if (disposableDomains.some((d) => email.endsWith(`@${d}`))) {
    risks.push("⚠️ disposable email");
  }
  if (row.video_url && row.x_handle) {
    const handleClean = row.x_handle.replace(/^@/, "").toLowerCase();
    if (!row.video_url.toLowerCase().includes(handleClean)) {
      risks.push("⚠️ video handle mismatch");
    }
  }
  return risks;
}

/**
 * Admin view of all submissions.
 */
export async function getAdminSubmissions(tierFilter?: string, statusFilter?: string) {
  try {
    let whereClauses: string[] = [];
    let params: any[] = [];

    if (tierFilter) {
      params.push(tierFilter);
      whereClauses.push(`tier = $${params.length}`);
    }
    if (statusFilter) {
      params.push(statusFilter);
      whereClauses.push(`status = $${params.length}`);
    }

    const where = whereClauses.length > 0 ? `where ${whereClauses.join(" and ")}` : "";
    const query = `
      select id, tier, machine_id, operator_wallet, payout_wallet,
             name, email, is_student, x_handle, video_url,
             machine_type, machine_description, show_public,
             status, rejection_reason, payout_tx_hash, queue_position,
             submitted_at, reviewed_at, paid_at
        from "${APP_SCHEMA}".campaign_submissions
       ${where}
       order by submitted_at asc
    `;
    const { rows } = await pool.query(query, params);
    return rows.map((r: any) => ({
      id: r.id,
      tier: r.tier,
      queueNumber: r.queue_position,
      machineId: r.machine_id,
      machineIdOnchain: r.machine_id,
      operatorWallet: r.operator_wallet,
      payoutWallet: r.payout_wallet,
      name: r.name,
      email: r.email,
      emailMasked: maskEmail(r.email),
      xHandle: r.x_handle,
      videoUrl: r.video_url || undefined,
      machineType: r.machine_type || undefined,
      machineDescription: r.machine_description || undefined,
      displayPublic: r.show_public,
      status: r.status,
      rejectionReason: r.rejection_reason || undefined,
      payoutTxHash: r.payout_tx_hash || undefined,
      submittedAt: r.submitted_at,
      reviewedAt: r.reviewed_at || undefined,
      paidAt: r.paid_at || undefined,
      risks: computeRisks(r),
    }));
  } catch {
    return [];
  }
}

/**
 * Admin action to approve, reject, or mark paid a submission.
 */
export async function reviewCampaignSubmission(params: {
  id: number;
  action: "approve" | "reject" | "mark_paid";
  rejectionReason?: string;
  payoutTxHash?: string;
}) {
  const { id, action, rejectionReason, payoutTxHash } = params;

  if (action === "reject" && !rejectionReason?.trim()) {
    const err: any = new Error("Rejection reason is required when rejecting a submission");
    err.code = "REASON_REQUIRED";
    err.status = 400;
    throw err;
  }

  if (action === "mark_paid" && !payoutTxHash?.trim()) {
    const err: any = new Error(
      "Payout transaction hash is required when marking a submission as paid",
    );
    err.code = "TX_HASH_REQUIRED";
    err.status = 400;
    throw err;
  }

  const queryParams: unknown[] = [id];
  let changes = "status = 'approved'";
  let condition = "";

  if (action === "reject") {
    queryParams.push(rejectionReason);
    changes = "status = 'rejected', rejection_reason = $2";
  } else if (action === "mark_paid") {
    const current = await pool.query<{ status: string; tier: string; payout_wallet: string }>(
      `select status, tier, payout_wallet from "${APP_SCHEMA}".campaign_submissions where id = $1`,
      [id],
    );
    const submission = current.rows[0];
    if (!submission) {
      const err: any = new Error(`Submission #${id} not found`);
      err.code = "NOT_FOUND";
      err.status = 404;
      throw err;
    }
    if (submission.status !== "approved") {
      throw new PayoutError(
        "NOT_APPROVED",
        "Only an approved submission can be marked as paid.",
        409,
      );
    }
    const hash = payoutTxHash!.trim().toLowerCase();
    await assertUsdgPayout({
      txHash: hash,
      recipient: submission.payout_wallet,
      rewardUsdg: TIER_CONFIG[submission.tier as CampaignTier].rewardUsdg,
      submission: { programme: "campaign", id },
    });
    queryParams.push(hash);
    changes = "status = 'paid', payout_tx_hash = $2, paid_at = now()";
    condition = " and status = 'approved'";
  }

  const safeQuery = `
    update "${APP_SCHEMA}".campaign_submissions
       set reviewed_at = now(), ${changes}
     where id = $1${condition}
     returning id, status, tier, machine_id
  `;

  const { rows, rowCount } = await pool.query(safeQuery, queryParams);
  if (!rowCount || rowCount === 0) {
    const err: any = new Error(`Submission #${id} not found`);
    err.code = "NOT_FOUND";
    err.status = 404;
    throw err;
  }

  return rows[0];
}
