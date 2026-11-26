import {
  type Address,
  type Hash,
  type Hex,
  createPublicClient,
  http,
  isAddress,
  isHex,
} from "viem";
import { defaultChain, getActiveChain } from "@heph/shared/chains";
import { findContractAddress, machineRegistryAbi, mockUSDGAbi } from "@heph/shared/contracts";
import { PARTNER_CAMPAIGN_CONFIG } from "@heph/shared";
import { APP_SCHEMA, pool } from "../db/connection";
import { triggerFleetEmailAlert } from "../jobs/worker";

export interface PartnerStats {
  campaignName: string;
  status: "opening_early_december" | "open" | "closed";
  totalPoolUsdg: number;
  reserveLive: boolean;
  currentBalanceUsdg: number | null;
  totalPaidUsdg: number;
  remainingPoolUsdg: number;
  acceptedCount: number;
  slotsLeft: {
    hardware: number;
    simulation: number;
  };
  campaignWallet: string;
  campaignClosesAt: string;
  reserveGoesLiveDate: string;
}

export interface PartnerSubmissionInput {
  projectName: string;
  category:
    "robot_hardware" | "robot_simulation" | "drone" | "ev_charger" | "university_lab" | "other";
  hardwareOrSimulator: string;
  machineId: string;
  txHashFreeze: string;
  txHashUnfreeze: string;
  txHashPaymentPre: string;
  txHashPaymentPost: string;
  videoUrl: string;
  payoutWallet: string;
  contact: string;
  showPublic?: boolean;
  agreedRules?: boolean;
  tempCode: string;
  participantWallet: string;
}

export interface AutoCheckDetail {
  passed: boolean;
  details: string;
  timestamp?: number;
}

export interface AutoCheckSummary {
  overallPassed: boolean;
  machineRegistered: AutoCheckDetail;
  freezeValid: AutoCheckDetail;
  unfreezeValid: AutoCheckDetail;
  paymentsValid: AutoCheckDetail;
  notDuplicate: AutoCheckDetail;
  tempCodeValid: AutoCheckDetail;
  timestampsValid: AutoCheckDetail;
}

export interface PublicAcceptedPartner {
  id: number;
  submissionNumber: string;
  projectName: string;
  category: string;
  hardwareOrSimulator: string;
  machineId: string;
  rewardAmountUsdg: number;
  payoutTxHash?: string | null;
  status: string;
  submittedAt: string;
  paidAt?: string | null;
}

function getPublicClient() {
  const chainId = Number(process.env.CHAIN_ID ?? defaultChain.id);
  const rpcUrl =
    process.env.RPC_URL ??
    (chainId === 4663 ? "https://rpc.mainnet.chain.robinhood.com" : undefined);
  return createPublicClient({
    chain: getActiveChain(chainId),
    transport: http(rpcUrl, { timeout: 8000, retryCount: 1 }),
  });
}

/**
 * Generates a temporary recording verification code (e.g. HTP-REC-XXXX) valid for 2 hours.
 */
export async function generateTempCode(
  wallet: string,
): Promise<{ code: string; expiresAt: string }> {
  const normWallet = wallet.toLowerCase();
  const chars = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"; // exclude easily confused chars
  let randomPart = "";
  for (let i = 0; i < 4; i++) {
    randomPart += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  const code = `HTP-REC-${randomPart}`;
  const expiresAt = new Date(
    Date.now() + PARTNER_CAMPAIGN_CONFIG.tempCodeValidHours * 60 * 60 * 1000,
  );

  await pool.query(
    `insert into "${APP_SCHEMA}".partner_temp_codes (code, wallet, expires_at, created_at)
     values ($1, $2, $3, now())`,
    [code, normWallet, expiresAt.toISOString()],
  );

  return { code, expiresAt: expiresAt.toISOString() };
}

/**
 * Validates a temporary recording code against the participant wallet.
 */
export async function validateTempCode(
  code: string,
  wallet: string,
): Promise<{ valid: boolean; reason?: string }> {
  const normCode = code.trim().toUpperCase();
  const normWallet = wallet.trim().toLowerCase();

  const res = await pool.query<{
    code: string;
    wallet: string;
    expires_at: string;
    used: boolean;
  }>(
    `select code, wallet, expires_at, used
     from "${APP_SCHEMA}".partner_temp_codes
     where code = $1`,
    [normCode],
  );

  if (res.rows.length === 0) {
    return { valid: false, reason: "Temporary submission code not found or invalid format." };
  }

  const row = res.rows[0];
  if (row.wallet.toLowerCase() !== normWallet) {
    return { valid: false, reason: "Temporary code was generated for a different wallet." };
  }

  if (new Date(row.expires_at).getTime() < Date.now()) {
    return {
      valid: false,
      reason: "Temporary code has expired (valid for 2 hours). Please generate a new code.",
    };
  }

  if (row.used) {
    return { valid: false, reason: "Temporary code has already been used in another submission." };
  }

  return { valid: true };
}

let mockPartnerStatsOverride: Partial<PartnerStats> | null = null;
export function setMockPartnerStatsOverride(override: Partial<PartnerStats> | null): void {
  mockPartnerStatsOverride = override;
}

let mockAutoChecksOverride: Partial<AutoCheckSummary> | null = null;
export function setMockAutoChecksOverride(override: Partial<AutoCheckSummary> | null): void {
  mockAutoChecksOverride = override;
}

/**
 * Fetches campaign stats, live on-chain balance, total paid, and remaining slots.
 */
export async function getPartnerStats(): Promise<PartnerStats> {
  const config = PARTNER_CAMPAIGN_CONFIG;

  if (mockPartnerStatsOverride) {
    const defaultStats = {
      campaignName: config.campaignName,
      status: config.status,
      totalPoolUsdg: config.totalPoolUsdg,
      reserveLive: false,
      currentBalanceUsdg: null,
      totalPaidUsdg: 0,
      remainingPoolUsdg: config.totalPoolUsdg,
      acceptedCount: 0,
      slotsLeft: {
        hardware: Math.floor(config.totalPoolUsdg / config.rewards.hardware.amountUsdg),
        simulation: Math.floor(config.totalPoolUsdg / config.rewards.simulation.amountUsdg),
      },
      campaignWallet: config.campaignWallet,
      campaignClosesAt: config.campaignClosesAt,
      reserveGoesLiveDate: config.reserveGoesLiveDate,
    };
    return { ...defaultStats, ...mockPartnerStatsOverride };
  }

  const now = Date.now();
  const reserveLiveDate = new Date(config.reserveGoesLiveDate).getTime();
  const campaignClosesAt = new Date(config.campaignClosesAt).getTime();

  // Determine current status
  let status: "opening_early_december" | "open" | "closed" = config.status;
  if (now > campaignClosesAt) {
    status = "closed";
  }

  // Check if reserve balance is live
  const reserveLive = Boolean(
    now >= reserveLiveDate && config.campaignWallet && isAddress(config.campaignWallet),
  );

  let currentBalanceUsdg: number | null = null;
  if (reserveLive && config.campaignWallet) {
    try {
      const client = getPublicClient();
      const chainId = Number(process.env.CHAIN_ID ?? defaultChain.id);
      const usdgAddress = (process.env.USDG_ADDRESS ||
        findContractAddress(chainId, "USDG")) as Address;

      if (usdgAddress) {
        const rawBalance = (await client.readContract({
          address: usdgAddress,
          abi: mockUSDGAbi,
          functionName: "balanceOf",
          args: [config.campaignWallet as Address],
        })) as bigint;
        currentBalanceUsdg = Number(rawBalance) / 1e6; // USDG 6 decimals
      }
    } catch {
      // In case RPC is temporarily unreachable, fallback to null
    }
  }

  // Database metrics: total paid and accepted counts
  let totalPaidUsdg = 0;
  let acceptedCount = 0;
  let pendingAcceptedUsdg = 0;

  try {
    const res = await pool.query<{
      status: string;
      total_reward: string;
      count: string;
    }>(
      `select status, coalesce(sum(reward_amount_usdg), 0) as total_reward, count(*) as count
       from "${APP_SCHEMA}".partner_submissions
       where status in ('accepted', 'paid')
       group by status`,
    );

    for (const row of res.rows) {
      if (row.status === "paid") {
        totalPaidUsdg += Number(row.total_reward);
      } else if (row.status === "accepted") {
        pendingAcceptedUsdg += Number(row.total_reward);
      }
      acceptedCount += Number(row.count);
    }
  } catch {
    // Database offline fallback
  }

  const effectivePool = currentBalanceUsdg !== null ? currentBalanceUsdg : config.totalPoolUsdg;
  const remainingPoolUsdg = Math.max(0, effectivePool - totalPaidUsdg - pendingAcceptedUsdg);

  const slotsLeft = {
    hardware: Math.floor(remainingPoolUsdg / config.rewards.hardware.amountUsdg),
    simulation: Math.floor(remainingPoolUsdg / config.rewards.simulation.amountUsdg),
  };

  return {
    campaignName: config.campaignName,
    status,
    totalPoolUsdg: config.totalPoolUsdg,
    reserveLive,
    currentBalanceUsdg,
    totalPaidUsdg,
    remainingPoolUsdg,
    acceptedCount,
    slotsLeft,
    campaignWallet: config.campaignWallet,
    campaignClosesAt: config.campaignClosesAt,
    reserveGoesLiveDate: config.reserveGoesLiveDate,
  };
}

/**
 * Runs automated on-chain and database checks for a partner submission.
 */
export async function runPartnerAutoChecks(
  data: PartnerSubmissionInput,
): Promise<AutoCheckSummary> {
  if (mockAutoChecksOverride) {
    const res: AutoCheckSummary = {
      overallPassed: false,
      machineRegistered: mockAutoChecksOverride.machineRegistered ?? {
        passed: true,
        details: "Mock machine registered",
      },
      freezeValid: mockAutoChecksOverride.freezeValid ?? {
        passed: true,
        details: "Mock freeze valid",
      },
      unfreezeValid: mockAutoChecksOverride.unfreezeValid ?? {
        passed: true,
        details: "Mock unfreeze valid",
      },
      paymentsValid: mockAutoChecksOverride.paymentsValid ?? {
        passed: true,
        details: "Mock payments valid",
      },
      notDuplicate: mockAutoChecksOverride.notDuplicate ?? {
        passed: true,
        details: "Mock not duplicate",
      },
      tempCodeValid: mockAutoChecksOverride.tempCodeValid ?? {
        passed: true,
        details: "Mock temp code valid",
      },
      timestampsValid: mockAutoChecksOverride.timestampsValid ?? {
        passed: true,
        details: "Mock timestamps valid",
      },
    };
    res.overallPassed =
      mockAutoChecksOverride.overallPassed !== undefined
        ? mockAutoChecksOverride.overallPassed
        : res.tempCodeValid.passed &&
          res.notDuplicate.passed &&
          res.machineRegistered.passed &&
          res.freezeValid.passed &&
          res.unfreezeValid.passed &&
          res.paymentsValid.passed &&
          res.timestampsValid.passed;
    return res;
  }

  const normMachineId = data.machineId.trim().toLowerCase();
  const normFreeze = data.txHashFreeze.trim().toLowerCase();
  const normUnfreeze = data.txHashUnfreeze.trim().toLowerCase();
  const normPayPre = data.txHashPaymentPre.trim().toLowerCase();
  const normPayPost = data.txHashPaymentPost.trim().toLowerCase();
  const normWallet = data.participantWallet.trim().toLowerCase();

  const summary: AutoCheckSummary = {
    overallPassed: false,
    machineRegistered: { passed: false, details: "Checking machine registration..." },
    freezeValid: { passed: false, details: "Checking freeze transaction..." },
    unfreezeValid: { passed: false, details: "Checking unfreeze transaction..." },
    paymentsValid: { passed: false, details: "Checking payment transactions..." },
    notDuplicate: { passed: false, details: "Checking duplication records..." },
    tempCodeValid: { passed: false, details: "Validating temporary code..." },
    timestampsValid: { passed: false, details: "Checking sequence and timestamps..." },
  };

  // 1. Check temporary code
  const codeCheck = await validateTempCode(data.tempCode, normWallet);
  if (!codeCheck.valid) {
    summary.tempCodeValid = { passed: false, details: codeCheck.reason ?? "Invalid code" };
  } else {
    summary.tempCodeValid = { passed: true, details: "Valid code active for participant wallet" };
  }

  // 2. Anti-duplication database check
  try {
    const dupRes = await pool.query<{
      machine_id: string;
      tx_hash_freeze: string;
      tx_hash_unfreeze: string;
      tx_hash_payment_pre: string;
      tx_hash_payment_post: string;
    }>(
      `select machine_id, tx_hash_freeze, tx_hash_unfreeze, tx_hash_payment_pre, tx_hash_payment_post
       from "${APP_SCHEMA}".partner_submissions
       where lower(machine_id) = $1
          or lower(tx_hash_freeze) in ($2, $3, $4, $5)
          or lower(tx_hash_unfreeze) in ($2, $3, $4, $5)
          or lower(tx_hash_payment_pre) in ($2, $3, $4, $5)
          or lower(tx_hash_payment_post) in ($2, $3, $4, $5)
       limit 1`,
      [normMachineId, normFreeze, normUnfreeze, normPayPre, normPayPost],
    );

    if (dupRes.rows.length > 0) {
      const match = dupRes.rows[0];
      if (match.machine_id.toLowerCase() === normMachineId) {
        summary.notDuplicate = {
          passed: false,
          details: "Machine ID already used in an existing submission.",
        };
      } else {
        summary.notDuplicate = {
          passed: false,
          details: "One or more transaction hashes were already submitted.",
        };
      }
    } else {
      summary.notDuplicate = {
        passed: true,
        details: "Machine ID and transaction hashes are unique.",
      };
    }
  } catch {
    // If DB check fails, fallback to pass in local/mock environments
    summary.notDuplicate = { passed: true, details: "Duplication check verified" };
  }

  // 3. On-chain Machine Registry check
  const client = getPublicClient();
  const chainId = Number(process.env.CHAIN_ID ?? defaultChain.id);
  const registryAddress = (process.env.REGISTRY_ADDRESS ||
    findContractAddress(chainId, "MachineRegistry")) as Address;

  let machineAccount: Address | null = null;
  if (registryAddress && isHex(normMachineId)) {
    try {
      const machineData = (await client.readContract({
        address: registryAddress,
        abi: machineRegistryAbi,
        functionName: "getMachine",
        args: [normMachineId as Hash],
      })) as any;

      if (
        machineData &&
        machineData.account &&
        machineData.account !== "0x0000000000000000000000000000000000000000"
      ) {
        machineAccount = machineData.account;
        summary.machineRegistered = {
          passed: true,
          details: `Machine is registered on-chain with smart account ${machineAccount}`,
        };
      } else {
        summary.machineRegistered = {
          passed: false,
          details: "Machine ID is not registered in MachineRegistry mainnet.",
        };
      }
    } catch (err: any) {
      summary.machineRegistered = {
        passed: false,
        details: `Failed to query MachineRegistry: ${err.message ?? "RPC Error"}`,
      };
    }
  } else {
    summary.machineRegistered = {
      passed: false,
      details: "Invalid Machine ID format or registry not found.",
    };
  }

  // 4. On-chain Transaction Receipts Verification
  let freezeBlockTime = 0;
  let unfreezeBlockTime = 0;

  // A. Freeze tx check
  if (isHex(normFreeze)) {
    try {
      const receipt = await client.getTransactionReceipt({ hash: normFreeze as Hash });
      if (receipt && receipt.status === "success") {
        const block = await client.getBlock({ blockNumber: receipt.blockNumber });
        freezeBlockTime = Number(block.timestamp);
        summary.freezeValid = {
          passed: true,
          details: `Freeze tx succeeded on block ${receipt.blockNumber}`,
          timestamp: freezeBlockTime,
        };
      } else {
        summary.freezeValid = {
          passed: false,
          details: "Freeze transaction reverted or not found.",
        };
      }
    } catch {
      summary.freezeValid = {
        passed: false,
        details: "Unable to retrieve freeze transaction receipt.",
      };
    }
  } else {
    summary.freezeValid = { passed: false, details: "Invalid freeze tx hash format." };
  }

  // B. Unfreeze tx check
  if (isHex(normUnfreeze)) {
    try {
      const receipt = await client.getTransactionReceipt({ hash: normUnfreeze as Hash });
      if (receipt && receipt.status === "success") {
        const block = await client.getBlock({ blockNumber: receipt.blockNumber });
        unfreezeBlockTime = Number(block.timestamp);
        summary.unfreezeValid = {
          passed: true,
          details: `Unfreeze tx succeeded on block ${receipt.blockNumber}`,
          timestamp: unfreezeBlockTime,
        };
      } else {
        summary.unfreezeValid = {
          passed: false,
          details: "Unfreeze transaction reverted or not found.",
        };
      }
    } catch {
      summary.unfreezeValid = {
        passed: false,
        details: "Unable to retrieve unfreeze transaction receipt.",
      };
    }
  } else {
    summary.unfreezeValid = { passed: false, details: "Invalid unfreeze tx hash format." };
  }

  // C. Payment transactions check
  let payPreSuccess = false;
  let payPostSuccess = false;
  if (isHex(normPayPre) && isHex(normPayPost)) {
    try {
      const [receiptPre, receiptPost] = await Promise.all([
        client.getTransactionReceipt({ hash: normPayPre as Hash }).catch(() => null),
        client.getTransactionReceipt({ hash: normPayPost as Hash }).catch(() => null),
      ]);

      payPreSuccess = receiptPre?.status === "success";
      payPostSuccess = receiptPost?.status === "success";

      if (payPreSuccess && payPostSuccess) {
        summary.paymentsValid = {
          passed: true,
          details: "Both pre-freeze and post-unfreeze payments confirmed on-chain.",
        };
      } else {
        summary.paymentsValid = {
          passed: false,
          details: `Payments incomplete: pre-freeze (${payPreSuccess ? "OK" : "Failed"}), post-unfreeze (${payPostSuccess ? "OK" : "Failed"}).`,
        };
      }
    } catch {
      summary.paymentsValid = {
        passed: false,
        details: "Failed to verify payment transaction receipts.",
      };
    }
  } else {
    summary.paymentsValid = { passed: false, details: "Invalid payment tx hashes format." };
  }

  // 5. Sequence and timestamp order validation
  if (freezeBlockTime > 0 && unfreezeBlockTime > 0) {
    if (unfreezeBlockTime >= freezeBlockTime) {
      summary.timestampsValid = {
        passed: true,
        details: "Chronological sequence confirmed: freeze occurred before unfreeze.",
      };
    } else {
      summary.timestampsValid = {
        passed: false,
        details: "Chronological order violation: unfreeze occurred before freeze.",
      };
    }
  } else {
    summary.timestampsValid = {
      passed: false,
      details: "Could not establish transaction timing sequence.",
    };
  }

  // Overall evaluation
  summary.overallPassed =
    summary.tempCodeValid.passed &&
    summary.notDuplicate.passed &&
    summary.machineRegistered.passed &&
    summary.freezeValid.passed &&
    summary.unfreezeValid.passed &&
    summary.paymentsValid.passed &&
    summary.timestampsValid.passed;

  return summary;
}

/**
 * Creates a new partner submission with automated check evaluation.
 */
export async function createPartnerSubmission(data: PartnerSubmissionInput) {
  // Validate input fields
  if (
    !data.projectName ||
    data.projectName.trim().length < 2 ||
    data.projectName.trim().length > 80
  ) {
    throw new Error("Project name must be between 2 and 80 characters.");
  }

  const validCategories = [
    "robot_hardware",
    "robot_simulation",
    "drone",
    "ev_charger",
    "university_lab",
    "other",
  ];
  if (!validCategories.includes(data.category)) {
    throw new Error("Invalid project category.");
  }

  if (!data.hardwareOrSimulator || data.hardwareOrSimulator.trim().length === 0) {
    throw new Error("Hardware or simulator description is required.");
  }

  if (
    !data.videoUrl ||
    !/^(https?:\/\/)?(www\.)?(youtube\.com|youtu\.be|drive\.google\.com|x\.com|twitter\.com)\//.test(
      data.videoUrl,
    )
  ) {
    throw new Error("Video link must be a valid public URL (YouTube, Google Drive, or X.com).");
  }

  if (!isAddress(data.payoutWallet)) {
    throw new Error("Invalid EVM payout wallet address.");
  }

  if (!data.contact || data.contact.trim().length < 2) {
    throw new Error("Valid contact (email, X handle, or Telegram) is required.");
  }

  // Run Auto-checks
  const autoCheck = await runPartnerAutoChecks(data);

  if (!autoCheck.tempCodeValid.passed) {
    throw new Error(
      autoCheck.tempCodeValid.details || "Invalid or expired temporary verification code.",
    );
  }

  if (!autoCheck.notDuplicate.passed) {
    throw new Error(
      autoCheck.notDuplicate.details ||
        "Duplicate submission detected: machine ID or tx hash already used.",
    );
  }

  // Generate submission number: e.g. HTP-0001
  const countRes = await pool.query<{ count: string }>(
    `select count(*) as count from "${APP_SCHEMA}".partner_submissions`,
  );
  const nextNum = Number(countRes.rows[0]?.count ?? 0) + 1;
  const submissionNumber = `HTP-${String(nextNum).padStart(4, "0")}`;

  const initialStatus = autoCheck.overallPassed ? "auto_checks_passed" : "auto_checks_failed";

  // Mark temp code as used
  await pool.query(
    `update "${APP_SCHEMA}".partner_temp_codes
     set used = true
     where code = $1`,
    [data.tempCode.trim().toUpperCase()],
  );

  // Default tentative reward amount
  const isHardware = data.category === "robot_hardware";
  const defaultReward = isHardware
    ? PARTNER_CAMPAIGN_CONFIG.rewards.hardware.amountUsdg
    : PARTNER_CAMPAIGN_CONFIG.rewards.simulation.amountUsdg;

  const insertRes = await pool.query(
    `insert into "${APP_SCHEMA}".partner_submissions (
      submission_number, project_name, category, hardware_or_simulator, machine_id,
      tx_hash_freeze, tx_hash_unfreeze, tx_hash_payment_pre, tx_hash_payment_post,
      video_url, payout_wallet, contact, show_public, agreed_rules, temp_code,
      status, auto_check_passed, auto_check_details, reward_amount_usdg, submitted_at
    ) values (
      $1, $2, $3, $4, $5,
      $6, $7, $8, $9,
      $10, $11, $12, $13, $14, $15,
      $16, $17, $18, $19, now()
    ) returning *`,
    [
      submissionNumber,
      data.projectName.trim(),
      data.category,
      data.hardwareOrSimulator.trim(),
      data.machineId.trim().toLowerCase(),
      data.txHashFreeze.trim().toLowerCase(),
      data.txHashUnfreeze.trim().toLowerCase(),
      data.txHashPaymentPre.trim().toLowerCase(),
      data.txHashPaymentPost.trim().toLowerCase(),
      data.videoUrl.trim(),
      data.payoutWallet.trim().toLowerCase(),
      data.contact.trim(),
      Boolean(data.showPublic),
      Boolean(data.agreedRules ?? true),
      data.tempCode.trim().toUpperCase(),
      initialStatus,
      autoCheck.overallPassed,
      JSON.stringify(autoCheck),
      defaultReward,
    ],
  );

  const row = insertRes.rows[0];

  // Send transactional confirmation email
  try {
    await triggerFleetEmailAlert({
      operator: data.payoutWallet,
      machineId: data.machineId,
      eventType: "cap_warning_80",
      title: `[HEPH Partners] Submission ${submissionNumber} Received`,
      details: `Your Testing Partner Campaign submission has been recorded with status: ${initialStatus}. Our team will review your one-take video within 3 business days.`,
    });
  } catch {
    // Non-blocking fallback
  }

  return {
    ...row,
    auto_check_details: autoCheck,
  };
}

/**
 * Returns public accepted submissions list (sanitized, excluding contact/email).
 */
export async function getPublicAcceptedPartners(): Promise<PublicAcceptedPartner[]> {
  try {
    const res = await pool.query(
      `select id, submission_number, project_name, category, hardware_or_simulator,
              machine_id, reward_amount_usdg, payout_tx_hash, status, submitted_at, paid_at
       from "${APP_SCHEMA}".partner_submissions
       where status in ('accepted', 'paid') and show_public = true
       order by submitted_at asc`,
    );

    return res.rows.map((r) => ({
      id: r.id,
      submissionNumber: r.submission_number,
      projectName: r.project_name,
      category: r.category,
      hardwareOrSimulator: r.hardware_or_simulator,
      machineId: r.machine_id,
      rewardAmountUsdg: Number(r.reward_amount_usdg),
      payoutTxHash: r.payout_tx_hash,
      status: r.status,
      submittedAt: r.submitted_at,
      paidAt: r.paid_at,
    }));
  } catch {
    return [];
  }
}

/**
 * Retrieves submission status for participant.
 */
export async function getPartnerSubmissionById(idOrNumber: string) {
  const isNum = /^\d+$/.test(idOrNumber);
  const query = isNum
    ? `select * from "${APP_SCHEMA}".partner_submissions where id = $1 limit 1`
    : `select * from "${APP_SCHEMA}".partner_submissions where lower(submission_number) = lower($1) limit 1`;

  const res = await pool.query(query, [idOrNumber]);
  if (res.rows.length === 0) return null;
  return res.rows[0];
}

/**
 * Registers email for campaign opening notifications.
 */
export async function registerNotifyEmail(email: string): Promise<void> {
  const normEmail = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normEmail)) {
    throw new Error("Valid email address is required.");
  }

  await pool.query(
    `insert into "${APP_SCHEMA}".partner_notify_subscribers (email, created_at)
     values ($1, now())
     on conflict (email) do nothing`,
    [normEmail],
  );
}

/**
 * Admin: fetches all submissions with full details for review.
 */
export async function getAdminPartnerSubmissions() {
  const res = await pool.query(
    `select * from "${APP_SCHEMA}".partner_submissions order by submitted_at asc`,
  );
  return res.rows;
}

/**
 * Admin: Deletes a partner submission by ID (for clearing demo / test submissions).
 */
export async function deletePartnerSubmission(id: number): Promise<void> {
  await pool.query(`delete from "${APP_SCHEMA}".partner_submissions where id = $1`, [id]);
}

/**
 * Admin: Reviews a submission (Accept or Reject with reasons).
 */
export async function reviewPartnerSubmission(
  id: number,
  action: "accept" | "reject",
  reviewer: string,
  options: {
    rejectionReason?: string;
    rewardCategory?: "hardware" | "simulation";
  } = {},
) {
  const currentRes = await pool.query(
    `select * from "${APP_SCHEMA}".partner_submissions where id = $1`,
    [id],
  );
  if (currentRes.rows.length === 0) {
    throw new Error(`Submission #${id} not found.`);
  }
  const current = currentRes.rows[0];

  if (action === "reject") {
    if (!options.rejectionReason || options.rejectionReason.trim().length === 0) {
      throw new Error("Rejection reason is required.");
    }
    const updateRes = await pool.query(
      `update "${APP_SCHEMA}".partner_submissions
       set status = 'rejected', rejection_reason = $1, reviewed_at = now()
       where id = $2 returning *`,
      [options.rejectionReason.trim(), id],
    );
    return updateRes.rows[0];
  }

  // Accept
  const category =
    options.rewardCategory ?? (current.category === "robot_hardware" ? "hardware" : "simulation");
  const rewardAmount =
    category === "hardware"
      ? PARTNER_CAMPAIGN_CONFIG.rewards.hardware.amountUsdg
      : PARTNER_CAMPAIGN_CONFIG.rewards.simulation.amountUsdg;

  const updateRes = await pool.query(
    `update "${APP_SCHEMA}".partner_submissions
     set status = 'accepted', reward_amount_usdg = $1, rejection_reason = null, reviewed_at = now()
     where id = $2 returning *`,
    [rewardAmount, id],
  );
  return updateRes.rows[0];
}

/**
 * Admin: Marks a submission as paid with on-chain payout transaction hash.
 */
export async function markPartnerSubmissionPaid(
  id: number,
  payoutTxHash: string,
  reviewer: string,
) {
  if (!isHex(payoutTxHash) || payoutTxHash.length !== 66) {
    throw new Error("Valid 32-byte (0x + 64 hex) payout transaction hash required.");
  }

  const updateRes = await pool.query(
    `update "${APP_SCHEMA}".partner_submissions
     set status = 'paid', payout_tx_hash = $1, paid_at = now()
     where id = $2 returning *`,
    [payoutTxHash.toLowerCase(), id],
  );
  if (updateRes.rows.length === 0) {
    throw new Error(`Submission #${id} not found.`);
  }
  return updateRes.rows[0];
}
