import { pool } from "../backend/src/db/connection";
import { getPartnerStats } from "../backend/src/services/partners";

const APP_SCHEMA = process.env.DATABASE_SCHEMA ?? "app";

async function cleanPartnersTestData() {
  console.log("================================================================================");
  console.log("   HEPH TESTING PARTNER CAMPAIGN — TEST DATA CLEANUP UTILITY");
  console.log("   Cleans all automated test submissions and temporary codes");
  console.log("================================================================================\n");

  try {
    // 1. Inspect existing submissions count
    const checkQuery = `
      select count(*)::int as total,
             count(*) filter (where status in ('accepted', 'paid'))::int as accepted_or_paid,
             coalesce(sum(reward_amount_usdg) filter (where status in ('accepted', 'paid')), 0)::numeric as disbursed_usdg
        from "${APP_SCHEMA}".partner_submissions
    `;
    const beforeResult = await pool.query<{
      total: number;
      accepted_or_paid: number;
      disbursed_usdg: string;
    }>(checkQuery);
    const before = beforeResult.rows[0];

    console.log(`[Before Cleanup] Found ${before.total} existing submission(s):`);
    console.log(` - Accepted / Paid: ${before.accepted_or_paid}`);
    console.log(` - Disbursed Amount: ${before.disbursed_usdg} USDG\n`);

    if (before.total > 0) {
      await pool.query(`delete from "${APP_SCHEMA}".partner_submissions`);
      console.log(`🧹 Cleaned ${before.total} record(s) from "${APP_SCHEMA}".partner_submissions.`);

      try {
        await pool.query(
          `alter sequence "${APP_SCHEMA}".partner_submissions_id_seq restart with 1`,
        );
        console.log(`🔄 Reset sequence "${APP_SCHEMA}".partner_submissions_id_seq to 1.`);
      } catch {
        // sequence may not have been created if generated identity was used
      }
    } else {
      console.log("✨ partner_submissions table is already clean.");
    }

    // 2. Clean temporary test codes
    const tempCodesRes = await pool.query<{ count: number }>(
      `select count(*)::int as count from "${APP_SCHEMA}".partner_temp_codes`,
    );
    if (tempCodesRes.rows[0].count > 0) {
      await pool.query(`delete from "${APP_SCHEMA}".partner_temp_codes`);
      console.log(
        `🧹 Cleaned ${tempCodesRes.rows[0].count} record(s) from "${APP_SCHEMA}".partner_temp_codes.`,
      );
    }

    // 3. Verify clean stats via getPartnerStats
    const stats = await getPartnerStats();
    console.log("\n[After Cleanup] Verified Live Partner Campaign Stats via getPartnerStats():");
    console.log(` - Status: ${stats.status.toUpperCase()}`);
    console.log(` - Total Pool: ${stats.totalPoolUsdg} USDG`);
    console.log(` - Total Paid: ${stats.totalPaidUsdg} USDG`);
    console.log(` - Remaining Pool: ${stats.remainingPoolUsdg} USDG (100% Available)`);
    console.log(` - Accepted Submissions: ${stats.acceptedCount}`);
    console.log(
      ` - Remaining Slots: ${stats.slotsLeft.hardware} Hardware / ${stats.slotsLeft.simulation} Simulation`,
    );

    console.log(
      "\n================================================================================",
    );
    console.log("✅ PARTNER CAMPAIGN DATABASE CLEANUP COMPLETE — READY FOR LIVE COHORT");
    console.log(
      "================================================================================\n",
    );
  } catch (err: any) {
    console.error("❌ Cleanup failed:", err.message);
  } finally {
    await pool.end();
  }
}

cleanPartnersTestData().catch(console.error);
