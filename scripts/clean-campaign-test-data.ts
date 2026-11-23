import { pool } from "../backend/src/db/connection";
import { getCampaignStatus } from "../backend/src/services/campaign";

const APP_SCHEMA = process.env.DATABASE_SCHEMA ?? "app";

async function cleanCampaignTestData() {
  console.log("================================================================================");
  console.log("   HEPH MACHINE PASSPORT CAMPAIGN — TEST DATA CLEANUP UTILITY");
  console.log("   Cleans all test submissions prior to official Mainnet campaign launch");
  console.log("================================================================================\n");

  try {
    // 1. Inspect existing submissions count
    const checkQuery = `
      select count(*)::int as total,
             count(*) filter (where tier = 'real_machine')::int as real_machine,
             count(*) filter (where tier = 'passport')::int as passport
        from "${APP_SCHEMA}".campaign_submissions
    `;
    const beforeResult = await pool.query<{
      total: number;
      real_machine: number;
      passport: number;
    }>(checkQuery);
    const before = beforeResult.rows[0];

    console.log(`[Before Cleanup] Found ${before.total} existing submission(s):`);
    console.log(` - Real Machine ($100): ${before.real_machine}`);
    console.log(` - Passport ($25): ${before.passport}\n`);

    if (before.total === 0) {
      console.log("✨ Database table is already clean (0 submissions). No cleanup needed.");
    } else {
      // 2. Perform safe deletion
      const deleteQuery = `delete from "${APP_SCHEMA}".campaign_submissions`;
      await pool.query(deleteQuery);
      console.log(
        `🧹 Cleaned ${before.total} record(s) from "${APP_SCHEMA}".campaign_submissions.`,
      );

      // 3. Reset primary key sequence
      try {
        await pool.query(
          `alter sequence "${APP_SCHEMA}".campaign_submissions_id_seq restart with 1`,
        );
        console.log(`🔄 Reset ID sequence "${APP_SCHEMA}".campaign_submissions_id_seq to 1.`);
      } catch {
        // Ignore if sequence name differs
      }
    }

    // 4. Verify fresh slot status from Campaign Service
    const status = await getCampaignStatus();
    console.log("\n[After Cleanup] Verified Live Campaign Slots via getCampaignStatus():");
    console.log(` - Status: ${status.status.toUpperCase()}`);
    console.log(` - Server Time: ${status.serverTime}`);
    console.log(
      ` - Real Machine ($100 Tier): ${status.slots.real_machine.remaining} of ${status.slots.real_machine.total} slots left (Claimed: ${status.slots.real_machine.claimed}, Waiting list: ${status.slots.real_machine.waitingList})`,
    );
    console.log(
      ` - Passport ($25 Tier): ${status.slots.passport.remaining} of ${status.slots.passport.total} slots left (Claimed: ${status.slots.passport.claimed}, Waiting list: ${status.slots.passport.waitingList})`,
    );

    console.log(
      "\n================================================================================",
    );
    console.log("✅ DATABASE CLEANUP COMPLETE — READY FOR OFFICIAL 21 NOV 2026 LAUNCH");
    console.log(
      "================================================================================\n",
    );
  } catch (err: any) {
    console.error("❌ Cleanup failed:", err.message);
  } finally {
    await pool.end();
  }
}

cleanCampaignTestData().catch(console.error);
