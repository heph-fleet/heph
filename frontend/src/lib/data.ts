/**
 * SSOT for fees, prices, and sample machine data for HEPH frontend.
 * Converted from heph-site/js/data.js and aligned with on-chain contracts.
 */

export interface Machine {
  id: string;
  /** Full on-chain ID (bytes32 hex). Same as `id` for sample data. */
  fullId?: string;
  type: string;
  tier: "Bronze" | "Silver" | "Gold";
  lat: number;
  lon: number;
  e: number; // earned USDG
  s: number; // spent USDG
  days: number;
  viol: number;
  ptx: number; // per-transaction cap
  cap: number; // daily cap
  used: number; // spend used today
  allow: string; // allowed assets
  frozen: boolean;
  revoked: boolean;
  addr: string;
  pk: string;
  att: string | null;
  peaq: string | null;
  fleet: boolean;
  tx: Array<{
    k: number; // index in KIND
    a: string; // amount
    h: string; // tx hash
  }>;
  p?: [number, number, number?]; // projected coordinate on canvas
  o?: [number, number, number]; // cluster origin [ox, oy, r]
}

export const HEPH_DATA = {
  fee: {
    Bronze: 0.003, // 0.30%
    Silver: 0.0015, // 0.15%
    Gold: 0.0005, // 0.05%
  },
  protocol: 0.0005, // 0.05%
  sdk: 1, // $1 / device / month
  reg: 2, // $2 one-time registration
  facil: 0.001, // 0.1% facilitator
  pro: 99, // $99 / fleet / month
  prices: [
    ["Forge SDK", "$1", "per active device / month"],
    ["Registration", "$2", "one-time per device"],
    ["Hook fee", "0.05%", "of machine swap volume"],
    ["Facilitator", "0.1%", "per machine payment, HTTP 402"],
    ["Fleet Pro", "$99", "per fleet / month · Talos button, CSV"],
  ] as const,
  stake: {
    perMachineUsd: 25,
    floorUsd: 500,
    demoPriceUsd: 0.02,
    cooldownDays: 7, // Updated from 14 to 7 to match on-chain HephStake.sol SEC-CTR-03
    disputeDays: 7,
    slashPolicyPct: 10,
    slashFakePct: 50,
  },
};

export const MACHINE_TYPES = ["Delivery robot", "Charging dock", "Drone", "Sensor node"] as const;

export const MACHINE_TIERS = ["Bronze", "Silver", "Gold"] as const;

export const TIER_COLORS = {
  Bronze: "#D79763",
  Silver: "#CBD0D8",
  Gold: "#FFC266",
} as const;

export const KIND = [
  "Swap REWARD → USDG",
  "Pay charging dock · HTTP 402",
  "Pay data API · HTTP 402",
  "Swap blocked · over daily cap",
] as const;

// Seeded pseudorandom generator for deterministic sample fleet
function rng(seed: number) {
  let a = seed;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function generateSampleMachines(): Machine[] {
  const R = rng(46630);
  const types = ["Delivery robot", "Charging dock", "Drone", "Sensor node"];
  const pre = ["DLV", "CHG", "DRN", "SNS"];
  const tiers: Array<"Bronze" | "Silver" | "Gold"> = ["Bronze", "Silver", "Gold"];

  function hx(n: number) {
    let s = "";
    for (let i = 0; i < n; i++) s += ((R() * 16) | 0).toString(16);
    return s;
  }

  const list: Machine[] = [];
  for (let i = 0; i < 38; i++) {
    const k = i % 4;
    const tr = tiers[(R() * 3) | 0];
    const e = 1000 + ((R() * 9000) | 0);
    list.push({
      id: `${pre[k]}-${100 + i * 23}`,
      type: types[k],
      tier: tr,
      lat: (R() - 0.5) * 2.4,
      lon: R() * 6.283,
      e,
      s: Math.round(e * (0.2 + R() * 0.5)),
      days:
        tr === "Gold"
          ? 90 + ((R() * 200) | 0)
          : tr === "Silver"
            ? 30 + ((R() * 60) | 0)
            : (R() * 29) | 0,
      viol: tr === "Bronze" ? (R() * 3) | 0 : 0,
      ptx: 25,
      cap: 50,
      used: (R() * 50) | 0,
      allow: "REWARD, USDG",
      frozen: R() < 0.08,
      revoked: false,
      addr: `0x${hx(4)}…${hx(4)}`,
      pk: `0x${hx(8)}…${hx(4)}`,
      att: tr === "Gold" ? `0x${hx(10)}…${hx(4)}` : null,
      peaq: R() < 0.25 ? `did:peaq:${hx(8)}` : null,
      fleet: i < 12,
      tx: [0, 1, 2, 3, 4, 5].map(() => ({
        k: (R() * 4) | 0,
        a: (R() * 45 + 1).toFixed(2),
        h: `0x${hx(8)}…${hx(4)}`,
      })),
    });
  }
  return list;
}

export const SAMPLE_MACHINES: Machine[] = generateSampleMachines();

export function getMachineById(id: string): Machine | undefined {
  return SAMPLE_MACHINES.find((m) => m.id === id);
}
