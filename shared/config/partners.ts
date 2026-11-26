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
