import { randomInt } from "node:crypto";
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
import {
  PARTNER_CAMPAIGN_CONFIG,
  PARTNER_HARDWARE_ONLY_ITEM,
  PARTNER_REVIEW_ITEMS,
} from "@heph/shared";
import { APP_SCHEMA, pool } from "../db/connection";
import { triggerFleetEmailAlert } from "../jobs/worker";
import { evaluateCampaignWindow, evaluatePartnerEvidence } from "./partner-evidence";
import { assertUsdgPayout, PayoutError } from "./payout-verification";

export class PartnerError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: 400 | 403 | 404 | 409 = 400,
  ) {
    super(message);
  }
}

let clock: () => number = Date.now;
/** For tests. */
export function setPartnerClock(now: (() => number) | null): void {
  clock = now ?? Date.now;
}

/** After the deadline nothing new is taken, from anyone. */
export function isCampaignClosed(): boolean {
  const config = PARTNER_CAMPAIGN_CONFIG;
  return config.status === "closed" || clock() > Date.parse(config.campaignClosesAt);
}

export function assertCampaignNotClosed(): void {
  if (isCampaignClosed()) {
    throw new PartnerError("CAMPAIGN_CLOSED", "Submissions are closed.", 403);
  }
}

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
  campaignWindow: AutoCheckDetail;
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
    randomPart += chars.charAt(randomInt(chars.length));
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
  previousCode?: string,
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

  if (previousCode && previousCode === normCode) return { valid: true };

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
  previous?: { id: number; tempCode: string },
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
      campaignWindow: mockAutoChecksOverride.campaignWindow ?? {
        passed: true,
        details: "Mock campaign dates valid",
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
          res.timestampsValid.passed &&
          res.campaignWindow.passed;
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
    campaignWindow: { passed: false, details: "Checking campaign dates..." },
  };

  // 1. Check temporary code
  const codeCheck = await validateTempCode(data.tempCode, normWallet, previous?.tempCode);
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
       where status not in ('auto_checks_failed', 'rejected')
         and id <> $6
         and (lower(machine_id) = $1
          or lower(tx_hash_freeze) in ($2, $3, $4, $5)
          or lower(tx_hash_unfreeze) in ($2, $3, $4, $5)
          or lower(tx_hash_payment_pre) in ($2, $3, $4, $5)
          or lower(tx_hash_payment_post) in ($2, $3, $4, $5))
       limit 1`,
      [normMachineId, normFreeze, normUnfreeze, normPayPre, normPayPost, previous?.id ?? 0],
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
    summary.notDuplicate = {
      passed: false,
      details: "Duplicates could not be checked. Please try again.",
    };
  }

  // 3. On-chain Machine Registry check
  const client = getPublicClient();
  const chainId = Number(process.env.CHAIN_ID ?? defaultChain.id);
  const registryAddress = (process.env.REGISTRY_ADDRESS ||
    findContractAddress(chainId, "MachineRegistry")) as Address;

  let machine: { account: Address; operator: Address } | null = null;
  let registeredAt: bigint | null = null;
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
        machine = { account: machineData.account, operator: machineData.operator };
        registeredAt = BigInt(machineData.registeredAt);
        const ownsIt = String(machineData.operator).toLowerCase() === normWallet;
        summary.machineRegistered = {
          passed: ownsIt,
          details: ownsIt
            ? `Machine is registered on-chain with smart account ${machineData.account}`
            : "The participant wallet is not the operator of this machine.",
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

  // 4. What the four transactions did on-chain, and in which order
  const usdg = findContractAddress(chainId, "USDG") as Address | undefined;
  if (machine && usdg) {
    const receipt = (hash: string) =>
      isHex(hash)
        ? client.getTransactionReceipt({ hash: hash as Hash }).catch(() => null)
        : Promise.resolve(null);
    const [freeze, unfreeze, paymentPre, paymentPost] = await Promise.all(
      [normFreeze, normUnfreeze, normPayPre, normPayPost].map(receipt),
    );
    Object.assign(
      summary,
      evaluatePartnerEvidence({
        machineId: normMachineId,
        machine,
        registry: registryAddress,
        usdg,
        receipts: { freeze, unfreeze, paymentPre, paymentPost },
      }),
    );
    const blockTimes = await Promise.all(
      [freeze, unfreeze, paymentPre, paymentPost].map((found) =>
        found
          ? client
              .getBlock({ blockNumber: found.blockNumber })
              .then((block) => block.timestamp)
              .catch(() => null)
          : Promise.resolve(null),
      ),
    );
    summary.campaignWindow = evaluateCampaignWindow({
      opensAt: Date.parse(PARTNER_CAMPAIGN_CONFIG.cohortOpensAt),
      closesAt: Date.parse(PARTNER_CAMPAIGN_CONFIG.campaignClosesAt),
      registeredAt,
      blockTimes,
    });
  } else {
    const unchecked = {
      passed: false,
      details: "Not checked because the machine could not be read.",
    };
    summary.freezeValid = unchecked;
    summary.unfreezeValid = unchecked;
    summary.paymentsValid = unchecked;
    summary.timestampsValid = unchecked;
    summary.campaignWindow = unchecked;
  }

  // Overall evaluation
  summary.overallPassed =
    summary.tempCodeValid.passed &&
    summary.notDuplicate.passed &&
    summary.machineRegistered.passed &&
    summary.freezeValid.passed &&
    summary.unfreezeValid.passed &&
    summary.paymentsValid.passed &&
    summary.timestampsValid.passed &&
    summary.campaignWindow.passed;

  return summary;
}

const CATEGORIES = [
  "robot_hardware",
  "robot_simulation",
  "drone",
  "ev_charger",
  "university_lab",
  "other",
];
const VIDEO_URL =
  /^https:\/\/(www\.)?(youtube\.com|youtu\.be|drive\.google\.com|x\.com|twitter\.com)\/\S+$/;
const HASH = /^0x[0-9a-fA-F]{64}$/;

/** Every field of brief §4, with a message the participant can act on. */
export function validatePartnerInput(data: PartnerSubmissionInput): void {
  const fail = (message: string) => {
    throw new PartnerError("INVALID_INPUT", message);
  };
  const text = (value: unknown, min: number, max: number) =>
    typeof value === "string" && value.trim().length >= min && value.trim().length <= max;
  const hex = (value: unknown) => typeof value === "string" && HASH.test(value.trim());

  if (!data || typeof data !== "object") fail("The form is empty.");
  if (!text(data.projectName, 2, 80)) fail("Project name must be between 2 and 80 characters.");
  if (!CATEGORIES.includes(data.category)) fail("Invalid project category.");
  if (!text(data.hardwareOrSimulator, 1, 500)) {
    fail("Hardware or simulator description is required (500 characters at most).");
  }
  if (!hex(data.machineId)) fail("Machine ID must be 0x followed by 64 hex characters.");
  const transactions = [
    data.txHashFreeze,
    data.txHashUnfreeze,
    data.txHashPaymentPre,
    data.txHashPaymentPost,
  ];
  if (!transactions.every(hex)) {
    fail("Each transaction hash must be 0x followed by 64 hex characters.");
  }
  if (new Set(transactions.map((hash) => hash.trim().toLowerCase())).size !== 4) {
    fail("The four transaction hashes must be different.");
  }
  if (!text(data.videoUrl, 10, 500) || !VIDEO_URL.test(data.videoUrl.trim())) {
    fail("Video link must be a public https link on YouTube, Google Drive, or X.");
  }
  if (typeof data.payoutWallet !== "string" || !isAddress(data.payoutWallet.trim())) {
    fail("Invalid EVM payout wallet address.");
  }
  if (!text(data.contact, 2, 200)) fail("A contact (email, X handle, or Telegram) is required.");
  if (data.agreedRules !== true) fail("You must agree to the campaign rules.");
  if (!text(data.tempCode, 4, 40)) fail("The temporary recording code is required.");
}

const isUniqueViolation = (error: unknown) => (error as { code?: string })?.code === "23505";

/**
 * Creates a submission, or fixes the same participant's failed or rejected one for this
 * machine. The wallet comes from the signed-in session, never from the form.
 */
export async function createPartnerSubmission(data: PartnerSubmissionInput) {
  assertCampaignNotClosed();
  validatePartnerInput(data);
  const participant = data.participantWallet.trim().toLowerCase();
  const machineId = data.machineId.trim().toLowerCase();
  const code = data.tempCode.trim().toUpperCase();

  const earlier = await pool.query<{ id: number; temp_code: string }>(
    `select id, temp_code from "${APP_SCHEMA}".partner_submissions
     where lower(machine_id) = $1 and participant_wallet = $2
       and status in ('auto_checks_failed', 'rejected')
     order by id desc limit 1`,
    [machineId, participant],
  );
  const previous = earlier.rows[0]
    ? { id: earlier.rows[0].id, tempCode: earlier.rows[0].temp_code }
    : undefined;

  const autoCheck = await runPartnerAutoChecks(data, previous);
  if (!autoCheck.tempCodeValid.passed) {
    throw new PartnerError("INVALID_CODE", autoCheck.tempCodeValid.details);
  }
  if (!autoCheck.notDuplicate.passed) {
    throw new PartnerError("DUPLICATE", autoCheck.notDuplicate.details, 409);
  }

  const status = autoCheck.overallPassed ? "auto_checks_passed" : "auto_checks_failed";
  const reward =
    data.category === "robot_hardware"
      ? PARTNER_CAMPAIGN_CONFIG.rewards.hardware.amountUsdg
      : PARTNER_CAMPAIGN_CONFIG.rewards.simulation.amountUsdg;
  const values = [
    data.projectName.trim(),
    data.category,
    data.hardwareOrSimulator.trim(),
    machineId,
    data.txHashFreeze.trim().toLowerCase(),
    data.txHashUnfreeze.trim().toLowerCase(),
    data.txHashPaymentPre.trim().toLowerCase(),
    data.txHashPaymentPost.trim().toLowerCase(),
    data.videoUrl.trim(),
    data.payoutWallet.trim().toLowerCase(),
    data.contact.trim(),
    data.showPublic === true,
    code,
    status,
    autoCheck.overallPassed,
    JSON.stringify(autoCheck),
    reward,
    participant,
  ];

  const client = await pool.connect();
  let row;
  try {
    await client.query("begin");
    if (previous) {
      // The place in the queue follows the latest submission.
      const updated = await client.query(
        `update "${APP_SCHEMA}".partner_submissions set
           project_name = $1, category = $2, hardware_or_simulator = $3, machine_id = $4,
           tx_hash_freeze = $5, tx_hash_unfreeze = $6, tx_hash_payment_pre = $7,
           tx_hash_payment_post = $8, video_url = $9, payout_wallet = $10, contact = $11,
           show_public = $12, temp_code = $13, status = $14, auto_check_passed = $15,
           auto_check_details = $16, reward_amount_usdg = $17, participant_wallet = $18,
           agreed_rules = true, rejection_reason = null, review_checklist = null,
           reviewed_at = null, submitted_at = now()
         where id = $19 and status in ('auto_checks_failed', 'rejected') returning *`,
        [...values, previous.id],
      );
      row = updated.rows[0];
      if (!row) throw new PartnerError("DUPLICATE", "This entry was changed. Try again.", 409);
    } else {
      // The number follows the database id, so deleting an entry never causes a clash.
      const next = await client.query<{ id: string }>(
        `select nextval(pg_get_serial_sequence('"${APP_SCHEMA}".partner_submissions', 'id')) as id`,
      );
      const id = Number(next.rows[0].id);
      const inserted = await client.query(
        `insert into "${APP_SCHEMA}".partner_submissions (
           project_name, category, hardware_or_simulator, machine_id, tx_hash_freeze,
           tx_hash_unfreeze, tx_hash_payment_pre, tx_hash_payment_post, video_url,
           payout_wallet, contact, show_public, temp_code, status, auto_check_passed,
           auto_check_details, reward_amount_usdg, participant_wallet, id, submission_number,
           agreed_rules, submitted_at
         ) values (
           $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18,
           $19, $20, true, now()
         ) returning *`,
        [...values, id, `HTP-${String(id).padStart(4, "0")}`],
      );
      row = inserted.rows[0];
    }
    // The code is spent only when the entry passes, so a failed one can be fixed.
    if (autoCheck.overallPassed) {
      await client.query(
        `update "${APP_SCHEMA}".partner_temp_codes set used = true where code = $1`,
        [code],
      );
    }
    await client.query("commit");
  } catch (error) {
    await client.query("rollback").catch(() => {});
    if (isUniqueViolation(error)) {
      throw new PartnerError(
        "DUPLICATE",
        "Machine ID or a transaction hash is already used in another submission.",
        409,
      );
    }
    throw error;
  } finally {
    client.release();
  }

  // Send transactional confirmation email
  try {
    await triggerFleetEmailAlert({
      operator: data.payoutWallet,
      machineId: data.machineId,
      eventType: "cap_warning_80",
      title: `[HEPH Partners] Submission ${row.submission_number} Received`,
      details: `Your Testing Partner Campaign submission has been recorded with status: ${status}. Our team will review your one-take video within 3 business days.`,
    });
  } catch {
    // Non-blocking fallback
  }

  return { ...row, auto_check_details: autoCheck };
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
 * What anyone may learn about a submission. Numbers are sequential and therefore guessable,
 * so nothing that identifies the participant belongs here. New columns stay private unless
 * they are listed explicitly.
 */
export function toPublicSubmissionStatus(row: Record<string, unknown>) {
  return {
    submissionNumber: row.submission_number,
    status: row.status,
    autoCheckPassed: row.auto_check_passed,
    submittedAt: row.submitted_at,
    reviewedAt: row.reviewed_at,
    paidAt: row.paid_at,
  };
}

/**
 * Registers email for campaign opening notifications.
 */
export async function registerNotifyEmail(email: string): Promise<void> {
  const normEmail = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normEmail)) {
    throw new PartnerError("INVALID_INPUT", "Valid email address is required.");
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
 * A paid entry is part of the public record and stays.
 */
export async function deletePartnerSubmission(id: number): Promise<void> {
  const removed = await pool.query(
    `delete from "${APP_SCHEMA}".partner_submissions where id = $1 and status <> 'paid'`,
    [id],
  );
  if (removed.rowCount) return;
  const left = await pool.query(`select 1 from "${APP_SCHEMA}".partner_submissions where id = $1`, [
    id,
  ]);
  if (left.rows.length) {
    throw new PartnerError("ALREADY_PAID", "A paid submission cannot be deleted.", 409);
  }
}

const REVIEWABLE = {
  accept: ["auto_checks_passed", "in_review"],
  // An accepted entry that is not paid yet can still be turned down.
  reject: ["auto_checks_passed", "in_review", "auto_checks_failed", "accepted"],
};

export type ReviewChecklist = Record<string, { passed: boolean; note?: string }>;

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
    checklist?: ReviewChecklist;
  } = {},
) {
  if (action !== "accept" && action !== "reject") {
    throw new PartnerError("INVALID_ACTION", "Action must be accept or reject.");
  }
  const currentRes = await pool.query(
    `select * from "${APP_SCHEMA}".partner_submissions where id = $1`,
    [id],
  );
  const current = currentRes.rows[0];
  if (!current) throw new PartnerError("NOT_FOUND", `Submission #${id} not found.`, 404);
  const allowed = REVIEWABLE[action];
  if (!allowed.includes(current.status)) {
    throw new PartnerError(
      "WRONG_STATUS",
      `A submission with status "${current.status}" cannot be ${action}ed.`,
      409,
    );
  }

  const category =
    options.rewardCategory ?? (current.category === "robot_hardware" ? "hardware" : "simulation");
  const checklist: ReviewChecklist = {};
  for (const { key } of PARTNER_REVIEW_ITEMS) {
    const item = options.checklist?.[key];
    if (!item) continue;
    const note = typeof item.note === "string" ? item.note.trim().slice(0, 300) : "";
    checklist[key] = { passed: item.passed === true, ...(note ? { note } : {}) };
  }
  const saved = Object.keys(checklist).length ? JSON.stringify(checklist) : null;

  if (action === "reject") {
    const reason = options.rejectionReason?.trim();
    if (!reason) throw new PartnerError("REASON_REQUIRED", "Rejection reason is required.");
    const silent = Object.values(checklist).some((item) => !item.passed && !item.note);
    if (silent) {
      throw new PartnerError("REASON_REQUIRED", "Give a short reason for every failed item.");
    }
    return writeReview(
      id,
      allowed,
      `status = 'rejected', rejection_reason = $3, review_checklist = $4`,
      [reason.slice(0, 1000), saved],
    );
  }

  const missing = PARTNER_REVIEW_ITEMS.filter(
    ({ key }) =>
      (category === "hardware" || key !== PARTNER_HARDWARE_ONLY_ITEM) && !checklist[key]?.passed,
  );
  if (missing.length) {
    throw new PartnerError(
      "CHECKLIST_INCOMPLETE",
      `Confirm every checklist item before accepting: ${missing.map((m) => m.key).join(", ")}.`,
    );
  }
  const rewardAmount =
    category === "hardware"
      ? PARTNER_CAMPAIGN_CONFIG.rewards.hardware.amountUsdg
      : PARTNER_CAMPAIGN_CONFIG.rewards.simulation.amountUsdg;
  return writeReview(
    id,
    allowed,
    `status = 'accepted', reward_amount_usdg = $3, review_checklist = $4, rejection_reason = null`,
    [rewardAmount, saved],
  );
}

/** Writes only if nobody changed the status in the meantime. */
async function writeReview(id: number, from: string[], assignments: string, values: unknown[]) {
  const updated = await pool.query(
    `update "${APP_SCHEMA}".partner_submissions
     set ${assignments}, reviewed_at = now()
     where id = $1 and status = any($2) returning *`,
    [id, from, ...values],
  );
  if (!updated.rows[0]) {
    throw new PartnerError("WRONG_STATUS", "The submission changed. Reload and try again.", 409);
  }
  return updated.rows[0];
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

  const current = await pool.query<{
    status: string;
    payout_wallet: string;
    reward_amount_usdg: string;
  }>(
    `select status, payout_wallet, reward_amount_usdg
       from "${APP_SCHEMA}".partner_submissions where id = $1`,
    [id],
  );
  const submission = current.rows[0];
  if (!submission) {
    throw new PayoutError("NOT_FOUND", `Submission #${id} not found.`, 404);
  }
  if (submission.status !== "accepted") {
    throw new PayoutError(
      "NOT_ACCEPTED",
      "Only an accepted submission can be marked as paid.",
      409,
    );
  }
  await assertUsdgPayout({
    txHash: payoutTxHash,
    recipient: submission.payout_wallet,
    rewardUsdg: String(submission.reward_amount_usdg),
    submission: { programme: "partner", id },
  });

  const updateRes = await pool.query(
    `update "${APP_SCHEMA}".partner_submissions
     set status = 'paid', payout_tx_hash = $1, paid_at = now()
     where id = $2 and status = 'accepted' returning *`,
    [payoutTxHash.toLowerCase(), id],
  );
  if (updateRes.rows.length === 0) {
    throw new Error(`Submission #${id} not found.`);
  }
  return updateRes.rows[0];
}
