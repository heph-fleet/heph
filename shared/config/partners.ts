/**
 * HEPH Testing Partner Campaign Configuration (SSOT)
 * Based on: Dev Brief Testing Partner Campaign page (/partners).md
 */

export interface PartnerCategoryReward {
  label: string;
  definition: string;
  amountUsdg: number;
}

export interface PartnerCampaignConfig {
  campaignName: string;
  status: "opening_early_december" | "open" | "closed";
  totalPoolUsdg: number;
  passportFeeUsdg: number;
  reserveGoesLiveDate: string; // "2026-11-29T00:00:00Z"
  cohortOpensAt: string; // "2026-12-01T00:00:00Z"
  campaignClosesAt: string; // "2026-12-24T23:59:00Z"
  campaignWallet: string; // Set once provided by founder
  rewards: {
    hardware: PartnerCategoryReward;
    simulation: PartnerCategoryReward;
  };
  tempCodeValidHours: number;
}

export const PARTNER_CAMPAIGN_CONFIG: PartnerCampaignConfig = {
  campaignName: "HEPH Testing Partner Campaign",
  status: "opening_early_december",
  totalPoolUsdg: 1000,
  passportFeeUsdg: 2,
  reserveGoesLiveDate: "2026-11-29T00:00:00Z",
  cohortOpensAt: "2026-12-01T00:00:00Z",
  campaignClosesAt: "2026-12-24T23:59:00Z",
  campaignWallet: process.env.PARTNER_CAMPAIGN_WALLET ?? "", // Will be filled once founder provides address
  rewards: {
    hardware: {
      label: "Hardware",
      definition:
        "Real physical machine (robot arm, wheeled robot, drone, EV charger, IoT device) operated by participant.",
      amountUsdg: 100,
    },
    simulation: {
      label: "Simulation",
      definition:
        "Machine running in simulator: PX4/ArduPilot SITL, Gazebo, Isaac Sim, MuJoCo, OCPP simulator, or mock script.",
      amountUsdg: 25,
    },
  },
  tempCodeValidHours: 2,
};

/** What a reviewer confirms in the video before accepting (brief §3b). */
export const PARTNER_REVIEW_ITEMS = [
  { key: "oneTakeNoCuts", label: "1. One continuous take, 2–5 min, no cuts or edits." },
  { key: "tempCodeVisible", label: "2. Temporary code & clock visible at start of video." },
  { key: "machineRunning", label: "3. Machine or simulator clearly operating." },
  { key: "firstPaymentSuccess", label: "4. Step 3: First Machine Pay tx succeeds." },
  { key: "freezeRejectionVisible", label: "5. Step 4: Machine frozen, payment attempt rejected." },
  { key: "unfreezeRestored", label: "6. Step 5: Machine unfrozen, payment succeeds." },
  { key: "blockscoutVerified", label: "7. Step 6: Tx hashes opened on Blockscout match." },
  {
    key: "hardwarePhysicalReaction",
    label: "8. Hardware check: Physical reaction visible when frozen.",
  },
] as const;

export type PartnerReviewKey = (typeof PARTNER_REVIEW_ITEMS)[number]["key"];
/** Only a hardware reward needs the physical reaction. */
export const PARTNER_HARDWARE_ONLY_ITEM: PartnerReviewKey = "hardwarePhysicalReaction";
