import { pool, APP_SCHEMA } from "../backend/src/db/connection";
import { getPartnerStats } from "../backend/src/services/partners";

interface SeedPartner {
  submission_number: string;
  project_name: string;
  category:
    "robot_hardware" | "robot_simulation" | "drone" | "ev_charger" | "university_lab" | "other";
  hardware_or_simulator: string;
  machine_id: string;
  tx_hash_freeze: string;
  tx_hash_unfreeze: string;
  tx_hash_payment_pre: string;
  tx_hash_payment_post: string;
  video_url: string;
  payout_wallet: string;
  contact: string;
  show_public: boolean;
  agreed_rules: boolean;
  temp_code: string;
  status:
    | "received"
    | "auto_checks_passed"
    | "auto_checks_failed"
    | "in_review"
    | "accepted"
    | "rejected"
    | "paid";
  auto_check_passed: boolean;
  auto_check_details: any;
  rejection_reason?: string | null;
  reward_amount_usdg: number;
  payout_tx_hash?: string | null;
  submitted_offset_minutes: number;
  reviewed_offset_minutes?: number | null;
  paid_offset_minutes?: number | null;
}

const SAMPLE_SUBMISSIONS: SeedPartner[] = [
  {
    submission_number: "HTP-0001",
    project_name: "Aethon Autonomous Delivery B2",
    category: "robot_hardware",
    hardware_or_simulator: "Unitree B2 Quadruped + Jetson AGX Orin",
    machine_id: "0x3d3e000000000000000000000000000000000000000000000000000000000001",
    tx_hash_freeze: "0x1111111111111111111111111111111111111111111111111111111111111111",
    tx_hash_unfreeze: "0x2222222222222222222222222222222222222222222222222222222222222222",
    tx_hash_payment_pre: "0x3333333333333333333333333333333333333333333333333333333333333333",
    tx_hash_payment_post: "0x4444444444444444444444444444444444444444444444444444444444444444",
    video_url: "https://youtu.be/aethon_b2_testing_demo",
    payout_wallet: "0x89205A3A3b2A69De6Dbf7f01ED13B2108B2c43e7",
    contact: "lead@aethon-robotics.io",
    show_public: true,
    agreed_rules: true,
    temp_code: "HTP-REC-A1B2",
    status: "paid",
    auto_check_passed: true,
    auto_check_details: {
      overallPassed: true,
      machineRegistered: {
        passed: true,
        details: "Machine registered on-chain with smart account 0x8920...43e7",
      },
      freezeValid: { passed: true, details: "Freeze tx succeeded on block 12048" },
      unfreezeValid: { passed: true, details: "Unfreeze tx succeeded on block 12052" },
      paymentsValid: {
        passed: true,
        details: "Both pre-freeze and post-unfreeze payments confirmed",
      },
      notDuplicate: { passed: true, details: "Machine ID and transaction hashes are unique" },
      tempCodeValid: { passed: true, details: "Valid code active for participant wallet" },
      timestampsValid: {
        passed: true,
        details: "Sequence verified: Pre-Pay < Freeze < Unfreeze < Post-Pay",
      },
    },
    reward_amount_usdg: 100,
    payout_tx_hash: "0x7a1a20e925e17777777777777777777777777777777777777777777777777777",
    submitted_offset_minutes: 2880, // 2 days ago
    reviewed_offset_minutes: 1440, // 1 day ago
    paid_offset_minutes: 1400,
  },
  {
    submission_number: "HTP-0002",
    project_name: "AeroGrid Inspection SITL",
    category: "drone",
    hardware_or_simulator: "PX4 SITL + Gazebo Garden v8.1",
    machine_id: "0x3d3e000000000000000000000000000000000000000000000000000000000002",
    tx_hash_freeze: "0x5555555555555555555555555555555555555555555555555555555555555555",
    tx_hash_unfreeze: "0x6666666666666666666666666666666666666666666666666666666666666666",
    tx_hash_payment_pre: "0x7777777777777777777777777777777777777777777777777777777777777777",
    tx_hash_payment_post: "0x8888888888888888888888888888888888888888888888888888888888888888",
    video_url: "https://youtu.be/aerogrid_sitl_inspection",
    payout_wallet: "0x2546BcD3c84621e976D8185a91A922aE77ECEc30",
    contact: "devs@aerogrid.tech",
    show_public: true,
    agreed_rules: true,
    temp_code: "HTP-REC-C3D4",
    status: "accepted",
    auto_check_passed: true,
    auto_check_details: {
      overallPassed: true,
      machineRegistered: {
        passed: true,
        details: "Machine registered on-chain with smart account 0x2546...ec30",
      },
      freezeValid: { passed: true, details: "Freeze tx succeeded on block 12100" },
      unfreezeValid: { passed: true, details: "Unfreeze tx succeeded on block 12104" },
      paymentsValid: { passed: true, details: "Payment receipts verified from smart account" },
      notDuplicate: { passed: true, details: "Machine ID and transaction hashes are unique" },
      tempCodeValid: { passed: true, details: "Valid code active for participant wallet" },
      timestampsValid: { passed: true, details: "Sequence verified within campaign window" },
    },
    reward_amount_usdg: 25,
    payout_tx_hash: null, // Accepted, ready to be paid in admin panel!
    submitted_offset_minutes: 1080, // 18 hours ago
    reviewed_offset_minutes: 240, // 4 hours ago
  },
  {
    submission_number: "HTP-0003",
    project_name: "Kuka FlexCell Robotic Arm",
    category: "robot_hardware",
    hardware_or_simulator: "KUKA KR 6 R900 + Beckhoff TwinCAT PLC",
    machine_id: "0x3d3e000000000000000000000000000000000000000000000000000000000003",
    tx_hash_freeze: "0x9999999999999999999999999999999999999999999999999999999999999999",
    tx_hash_unfreeze: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    tx_hash_payment_pre: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    tx_hash_payment_post: "0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
    video_url: "https://youtu.be/kuka_flexcell_hardware_test",
    payout_wallet: "0xcd3B766CCDd6AE721141F452C550Ca635964ce71",
    contact: "kuka.ops@industrial-lab.de",
    show_public: true,
    agreed_rules: true,
    temp_code: "HTP-REC-E5F6",
    status: "auto_checks_passed", // Ready for admin review!
    auto_check_passed: true,
    auto_check_details: {
      overallPassed: true,
      machineRegistered: {
        passed: true,
        details: "Machine registered on-chain with smart account 0xcd3B...ce71",
      },
      freezeValid: { passed: true, details: "Freeze tx succeeded on block 12150" },
      unfreezeValid: { passed: true, details: "Unfreeze tx succeeded on block 12154" },
      paymentsValid: { passed: true, details: "Payment receipts verified from smart account" },
      notDuplicate: { passed: true, details: "Machine ID and transaction hashes are unique" },
      tempCodeValid: { passed: true, details: "Valid code active for participant wallet" },
      timestampsValid: { passed: true, details: "Sequence verified within campaign window" },
    },
    reward_amount_usdg: 100,
    submitted_offset_minutes: 120, // 2 hours ago
  },
  {
    submission_number: "HTP-0004",
    project_name: "ChargeVault Megawatt Dispenser",
    category: "ev_charger",
    hardware_or_simulator: "OCPP 2.0.1 OpenEVSE Commercial Controller",
    machine_id: "0x3d3e000000000000000000000000000000000000000000000000000000000004",
    tx_hash_freeze: "0xdddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
    tx_hash_unfreeze: "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
    tx_hash_payment_pre: "0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff",
    tx_hash_payment_post: "0x0000000000000000000000000000000000000000000000000000000000000044",
    video_url: "https://youtu.be/chargevault_ev_test",
    payout_wallet: "0xdD870fA1b7C4700F2BD7f44238821C26f7392148",
    contact: "fleet@chargevault.energy",
    show_public: true,
    agreed_rules: true,
    temp_code: "HTP-REC-G7H8",
    status: "in_review",
    auto_check_passed: true,
    auto_check_details: {
      overallPassed: true,
      machineRegistered: {
        passed: true,
        details: "Machine registered on-chain with smart account 0xdD87...2148",
      },
      freezeValid: { passed: true, details: "Freeze tx succeeded on block 12180" },
      unfreezeValid: { passed: true, details: "Unfreeze tx succeeded on block 12185" },
      paymentsValid: { passed: true, details: "Payment receipts verified from smart account" },
      notDuplicate: { passed: true, details: "Machine ID and transaction hashes are unique" },
      tempCodeValid: { passed: true, details: "Valid code active for participant wallet" },
      timestampsValid: { passed: true, details: "Sequence verified within campaign window" },
    },
    reward_amount_usdg: 100,
    submitted_offset_minutes: 45, // 45 minutes ago
  },
  {
    submission_number: "HTP-0005",
    project_name: "NUS Swarm Robotics Lab",
    category: "university_lab",
    hardware_or_simulator: "Isaac Sim 2024.1 + ROS 2 Iron",
    machine_id: "0x3d3e000000000000000000000000000000000000000000000000000000000005",
    tx_hash_freeze: "0x1212121212121212121212121212121212121212121212121212121212121212",
    tx_hash_unfreeze: "0x2323232323232323232323232323232323232323232323232323232323232323",
    tx_hash_payment_pre: "0x3434343434343434343434343434343434343434343434343434343434343434",
    tx_hash_payment_post: "0x4545454545454545454545454545454545454545454545454545454545454545",
    video_url: "https://drive.google.com/file/d/nus_swarm_video",
    payout_wallet: "0x587EFc69924B3c8Ff68833214539A3320e830182",
    contact: "swarm-lab@nus.edu.sg",
    show_public: false,
    agreed_rules: true,
    temp_code: "HTP-REC-J9K0",
    status: "rejected",
    auto_check_passed: false,
    rejection_reason: "Video cuts detected at 01:14. One continuous take required per Section 3.",
    auto_check_details: {
      overallPassed: false,
      machineRegistered: { passed: true, details: "Machine registered on-chain" },
      freezeValid: { passed: true, details: "Freeze tx succeeded" },
      unfreezeValid: { passed: true, details: "Unfreeze tx succeeded" },
      paymentsValid: { passed: true, details: "Payments confirmed" },
      notDuplicate: { passed: true, details: "Unique records" },
      tempCodeValid: { passed: true, details: "Valid code" },
      timestampsValid: { passed: false, details: "Video review failed: editing jump detected" },
    },
    reward_amount_usdg: 0,
    submitted_offset_minutes: 180, // 3 hours ago
    reviewed_offset_minutes: 60, // 1 hour ago
  },
];

async function seedLocalPartnerSubmissions() {
  console.log("================================================================================");
  console.log("   HEPH TESTING PARTNER CAMPAIGN — LOCALHOST SEED UTILITY");
  console.log("   Populates realistic sample submissions for local testing & video recording");
  console.log("================================================================================\n");

  try {
    // 1. Ensure table exists
    await pool.query(`
      create table if not exists "${APP_SCHEMA}".partner_submissions (
        id serial primary key,
        submission_number text not null unique,
        project_name text not null,
        category text not null,
        hardware_or_simulator text not null,
        machine_id text not null,
        tx_hash_freeze text not null,
        tx_hash_unfreeze text not null,
        tx_hash_payment_pre text not null,
        tx_hash_payment_post text not null,
        video_url text not null,
        payout_wallet text not null,
        contact text not null,
        show_public boolean not null default false,
        agreed_rules boolean not null default true,
        temp_code text not null,
        status text not null default 'received',
        auto_check_passed boolean not null default false,
        auto_check_details jsonb not null default '{}'::jsonb,
        rejection_reason text,
        reward_amount_usdg numeric(10, 2) not null default 0,
        payout_tx_hash text,
        submitted_at timestamptz not null default now(),
        reviewed_at timestamptz,
        paid_at timestamptz
      );
    `);

    // 2. Clean existing records first to avoid conflict
    await pool.query(`delete from "${APP_SCHEMA}".partner_submissions`);
    try {
      await pool.query(`alter sequence "${APP_SCHEMA}".partner_submissions_id_seq restart with 1`);
    } catch {
      // ignore sequence reset if identity
    }

    // 3. Insert each sample submission
    for (const sub of SAMPLE_SUBMISSIONS) {
      await pool.query(
        `insert into "${APP_SCHEMA}".partner_submissions (
          submission_number, project_name, category, hardware_or_simulator, machine_id,
          tx_hash_freeze, tx_hash_unfreeze, tx_hash_payment_pre, tx_hash_payment_post,
          video_url, payout_wallet, contact, show_public, agreed_rules, temp_code,
          status, auto_check_passed, auto_check_details, rejection_reason,
          reward_amount_usdg, payout_tx_hash, submitted_at, reviewed_at, paid_at
        ) values (
          $1, $2, $3, $4, $5,
          $6, $7, $8, $9,
          $10, $11, $12, $13, $14, $15,
          $16, $17, $18, $19,
          $20, $21,
          now() - ($22 || ' minutes')::interval,
          case when $23::int is not null then now() - ($23 || ' minutes')::interval else null end,
          case when $24::int is not null then now() - ($24 || ' minutes')::interval else null end
        )`,
        [
          sub.submission_number,
          sub.project_name,
          sub.category,
          sub.hardware_or_simulator,
          sub.machine_id.toLowerCase(),
          sub.tx_hash_freeze.toLowerCase(),
          sub.tx_hash_unfreeze.toLowerCase(),
          sub.tx_hash_payment_pre.toLowerCase(),
          sub.tx_hash_payment_post.toLowerCase(),
          sub.video_url,
          sub.payout_wallet.toLowerCase(),
          sub.contact,
          sub.show_public,
          sub.agreed_rules,
          sub.temp_code,
          sub.status,
          sub.auto_check_passed,
          JSON.stringify(sub.auto_check_details),
          sub.rejection_reason ?? null,
          sub.reward_amount_usdg,
          sub.payout_tx_hash ?? null,
          sub.submitted_offset_minutes,
          sub.reviewed_offset_minutes ?? null,
          sub.paid_offset_minutes ?? null,
        ],
      );
      console.log(
        `✅ Seeded [${sub.submission_number}] ${sub.project_name} (${sub.status.toUpperCase()}) — $${sub.reward_amount_usdg} USDG`,
      );
    }

    console.log(
      `\n🎉 Successfully seeded ${SAMPLE_SUBMISSIONS.length} sample partner submissions!`,
    );

    // 4. Verify live stats
    const stats = await getPartnerStats();
    console.log("\n[Live Partner Campaign Metrics]");
    console.log(` - Total Submissions Seeded: ${SAMPLE_SUBMISSIONS.length}`);
    console.log(` - Total Disbursed (Paid): ${stats.totalPaidUsdg} USDG`);
    console.log(` - Accepted / Paid Submissions: ${stats.acceptedCount}`);
    console.log(` - Remaining Pool: ${stats.remainingPoolUsdg} USDG`);
    console.log(
      ` - Remaining Slots: ${stats.slotsLeft.hardware} Hardware / ${stats.slotsLeft.simulation} Simulation`,
    );

    console.log(
      "\n================================================================================",
    );
    console.log("   DATA IS READY IN LOCALHOST! You can now check:");
    console.log("   1. Public Accepted List -> http://localhost:3000/partners (Bottom section)");
    console.log("   2. Admin Review Portal  -> http://localhost:3000/admin/partners");
    console.log(
      "================================================================================\n",
    );
  } catch (err: any) {
    console.error("❌ Seeding failed:", err.message);
  } finally {
    await pool.end();
  }
}

seedLocalPartnerSubmissions().catch(console.error);
