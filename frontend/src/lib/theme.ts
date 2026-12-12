/**
 * HEPH theme SSOT. Six themes coexist during the evaluation phase:
 * `dark` + `light` are unchanged (legacy preferences remain valid),
 * `brass` / `ash` / `maiden` / `sage` are new light mode candidates.
 * After a winner is chosen, the losing variants are removed from THEMES + index.css.
 */

export type Theme =
  | "dark"
  | "light"
  | "brass"
  | "ash"
  | "maiden"
  | "sage"
  | "slag"
  | "ledger"
  | "volt"
  | "aurum"
  | "abyss"
  | "ichor"
  | "hazard"
  | "receipt"
  | "phosphor"
  | "pcb"
  | "chart"
  | "verdigris"
  | "velvet"
  | "mission"
  | "drafting"
  | "copper"
  | "ticker"
  | "switchboard"
  | "hologram"
  | "marble"
  | "cleanroom"
  | "flir"
  | "quench"
  | "corten"
  | "lemnia";

export interface ThemeMeta {
  value: Theme;
  label: string;
  lore: string;
  /** Three preview dots: [bg, ink, accent]. */
  dots: [string, string, string];
  dark: boolean;
}

export const THEMES: ThemeMeta[] = [
  {
    value: "dark",
    label: "Obsidian Forge",
    lore: "Dark brutalist · molten core",
    dots: ["#050505", "#ede8df", "#ff5a1f"],
    dark: true,
  },
  {
    value: "light",
    label: "Blueprint Ceramic",
    lore: "Sand-cast ceramic · technical",
    dots: ["#f4efe6", "#141312", "#ff5a1f"],
    dark: false,
  },
  {
    value: "brass",
    label: "Talos Bronze",
    lore: "Talos guardian bronze · hardware",
    dots: ["#e6d3a3", "#1a130b", "#6f5614"],
    dark: false,
  },
  {
    value: "ash",
    label: "Etna Ash",
    lore: "Volcanic ash · maximum contrast",
    dots: ["#cfd8d2", "#101413", "#0b5f59"],
    dark: false,
  },
  {
    value: "maiden",
    label: "Golden Maiden",
    lore: "Golden handmaiden · burn $HEPH",
    dots: ["#f3dfae", "#171208", "#7a5f14"],
    dark: false,
  },
  {
    value: "sage",
    label: "Settlement Sage",
    lore: "Stablecoin settlement · live",
    dots: ["#ccd8b4", "#12160f", "#374f10"],
    dark: false,
  },
  {
    value: "slag",
    label: "Slag & Spark",
    lore: "Hephaestus forge · glowing embers",
    dots: ["#e6d9c2", "#201812", "#c2410c"],
    dark: false,
  },
  {
    value: "ledger",
    label: "Operator Ledger",
    lore: "Engineer ledger · Fleet Pro",
    dots: ["#edf0e0", "#141a10", "#3f6212"],
    dark: false,
  },
  {
    value: "volt",
    label: "Volt Dock",
    lore: "Charging station · x402 payments",
    dots: ["#e3ecf1", "#10161c", "#0284c7"],
    dark: false,
  },
  {
    value: "aurum",
    label: "Aurum Vault",
    lore: "Gold vault · stake $HEPH",
    dots: ["#f0e4c4", "#241a08", "#8a6d1c"],
    dark: false,
  },
  {
    value: "abyss",
    label: "Machine Abyss",
    lore: "Private machine room · session key",
    dots: ["#06181d", "#d9efe9", "#22d3ee"],
    dark: true,
  },
  {
    value: "ichor",
    label: "Ichor Vein",
    lore: "Talos divine ichor · kill switch",
    dots: ["#171009", "#ecdfc8", "#2dd4bf"],
    dark: true,
  },
  {
    value: "hazard",
    label: "Hazard Lockdown",
    lore: "Safety signs · fleet frozen",
    dots: ["#e3e1d8", "#141414", "#eab308"],
    dark: false,
  },
  {
    value: "receipt",
    label: "Thermal Receipt",
    lore: "Thermal receipt · x402 payment history",
    dots: ["#f2f2f0", "#111111", "#b91c1c"],
    dark: false,
  },
  {
    value: "phosphor",
    label: "Phosphor Terminal",
    lore: "Pons launch week · trading",
    dots: ["#04140b", "#b8f0c0", "#4ade80"],
    dark: true,
  },
  {
    value: "pcb",
    label: "PCB Secure Element",
    lore: "Circuit board · attestation & keys",
    dots: ["#0b2e23", "#f4f7f2", "#c9a227"],
    dark: true,
  },
  {
    value: "chart",
    label: "Frontier Chart",
    lore: "Expedition chart · first-mover",
    dots: ["#e8d9b0", "#2b1f10", "#b91c1c"],
    dark: false,
  },
  {
    value: "verdigris",
    label: "Verdigris Automaton",
    lore: "Aged bronze · patina & copper",
    dots: ["#1c1712", "#e8dcc3", "#43b3ae"],
    dark: true,
  },
  {
    value: "velvet",
    label: "Velvet Rope",
    lore: "Private club · non-public pool",
    dots: ["#0d0a12", "#ece4d8", "#c9a227"],
    dark: true,
  },
  {
    value: "mission",
    label: "Mission Control",
    lore: "Fleet operations · Talos interlock",
    dots: ["#0a0a08", "#ffb000", "#ff3131"],
    dark: true,
  },
  {
    value: "drafting",
    label: "Drafting Table",
    lore: "Technical drawing · immutable contracts",
    dots: ["#f7f5f0", "#1a2333", "#1d4ed8"],
    dark: false,
  },
  {
    value: "copper",
    label: "Copper Nail",
    lore: "Single copper nail · kill switch",
    dots: ["#efe8d8", "#221a12", "#b87333"],
    dark: false,
  },
  {
    value: "ticker",
    label: "Ticker Tape",
    lore: "Ticker tape · launch week",
    dots: ["#f3efdd", "#141414", "#15803d"],
    dark: false,
  },
  {
    value: "switchboard",
    label: "Switchboard Relay",
    lore: "Switchboard panel · x402 relay",
    dots: ["#171009", "#e8dcc3", "#eab308"],
    dark: true,
  },
  {
    value: "hologram",
    label: "Hologram ID",
    lore: "Identity foil · ERC-8004",
    dots: ["#080b16", "#e8ecf4", "#a78bfa"],
    dark: true,
  },
  {
    value: "marble",
    label: "Pentelic Marble",
    lore: "Hephaestus temple · protocol",
    dots: ["#f2efe8", "#1c1a17", "#1034a6"],
    dark: false,
  },
  {
    value: "cleanroom",
    label: "Cleanroom 590nm",
    lore: "Wafer photolithography · ISO 1",
    dots: ["#f7f3e3", "#161309", "#e59500"],
    dark: false,
  },
  {
    value: "flir",
    label: "FLIR Radiometric",
    lore: "LWIR thermography · thermal gradient",
    dots: ["#090514", "#f5f3ff", "#ffe600"],
    dark: true,
  },
  {
    value: "quench",
    label: "Quench Tank",
    lore: "Martensitic steel quench · spring blue temper",
    dots: ["#0c1013", "#e6edf2", "#2589d8"],
    dark: true,
  },
  {
    value: "corten",
    label: "Cor-Ten Monocoque",
    lore: "Weathering steel · field rivets",
    dots: ["#d8d1c5", "#261c14", "#b34714"],
    dark: false,
  },
  {
    value: "lemnia",
    label: "Terra Lemnia",
    lore: "Lemnos volcanic earth · Hephaestus seal",
    dots: ["#ede4d8", "#2a1b14", "#c24e26"],
    dark: false,
  },
];

const THEME_VALUES = new Set<string>(THEMES.map((t) => t.value));

export function isValidTheme(value: unknown): value is Theme {
  return typeof value === "string" && THEME_VALUES.has(value);
}

export function isDarkTheme(theme: Theme): boolean {
  return (
    theme === "dark" ||
    theme === "abyss" ||
    theme === "ichor" ||
    theme === "phosphor" ||
    theme === "pcb" ||
    theme === "verdigris" ||
    theme === "velvet" ||
    theme === "mission" ||
    theme === "switchboard" ||
    theme === "hologram" ||
    theme === "flir" ||
    theme === "quench"
  );
}

export function themeLabel(theme: Theme): string {
  return THEMES.find((t) => t.value === theme)?.label ?? theme;
}

export interface CanvasTierColors {
  Bronze: string;
  Silver: string;
  Gold: string;
}

export interface CanvasPalette {
  /** Primary canvas text/line color. */
  fg: string;
  /** Secondary canvas text/line color. */
  mut: string;
  /** Canvas small label color. */
  label: string;
  /** Grid/ring line color. */
  grid: string;
  /** Selection highlight color. */
  select: string;
  tier: CanvasTierColors;
  /** 3D MoltenScene edge color when inactive. */
  edge: number;
}

/**
 * Canvas palette per theme. Tier values are aligned with --tier-* in index.css.
 * All light variants use a light base; only `dark` is dark.
 */
export function canvasPalette(theme: Theme): CanvasPalette {
  switch (theme) {
    case "dark":
      return {
        fg: "#EDE8DF",
        mut: "rgba(237,232,223,0.12)",
        label: "#7A746C",
        grid: "rgba(237,232,223,0.12)",
        select: "#EDE8DF",
        tier: { Bronze: "#d79763", Silver: "#cbd0d8", Gold: "#ffc266" },
        edge: 0xede8df,
      };
    case "brass":
      return {
        fg: "#1a130b",
        mut: "rgba(26,19,11,0.16)",
        label: "#6d5f45",
        grid: "rgba(26,19,11,0.14)",
        select: "#1a130b",
        tier: { Bronze: "#8a5a1e", Silver: "#5b6b7a", Gold: "#8a6d1c" },
        edge: 0x2b2417,
      };
    case "ash":
      return {
        fg: "#101413",
        mut: "rgba(16,20,19,0.16)",
        label: "#55605a",
        grid: "rgba(16,20,19,0.13)",
        select: "#101413",
        tier: { Bronze: "#8a5324", Silver: "#46586a", Gold: "#8f6f0f" },
        edge: 0x232a28,
      };
    case "maiden":
      return {
        fg: "#171208",
        mut: "rgba(23,18,8,0.16)",
        label: "#6b5f45",
        grid: "rgba(23,18,8,0.14)",
        select: "#171208",
        tier: { Bronze: "#8f5a1f", Silver: "#526075", Gold: "#85701a" },
        edge: 0x2b2413,
      };
    case "sage":
      return {
        fg: "#12160f",
        mut: "rgba(18,22,15,0.16)",
        label: "#55604a",
        grid: "rgba(18,22,15,0.13)",
        select: "#12160f",
        tier: { Bronze: "#8a5a24", Silver: "#4c5f6b", Gold: "#7d6f14" },
        edge: 0x232a1e,
      };
    case "slag":
      return {
        fg: "#201812",
        mut: "rgba(32,24,18,0.16)",
        label: "#6a5844",
        grid: "rgba(32,24,18,0.14)",
        select: "#201812",
        tier: { Bronze: "#7a4a1c", Silver: "#4e5a68", Gold: "#8a6d1c" },
        edge: 0x2e2620,
      };
    case "ledger":
      return {
        fg: "#141a10",
        mut: "rgba(20,26,16,0.16)",
        label: "#55614a",
        grid: "rgba(20,26,16,0.13)",
        select: "#141a10",
        tier: { Bronze: "#7d5a24", Silver: "#46586a", Gold: "#8a6f0f" },
        edge: 0x232a20,
      };
    case "volt":
      return {
        fg: "#10161c",
        mut: "rgba(16,22,28,0.16)",
        label: "#4e5f6d",
        grid: "rgba(16,22,28,0.13)",
        select: "#10161c",
        tier: { Bronze: "#8a5a24", Silver: "#475569", Gold: "#a37f0a" },
        edge: 0x232e36,
      };
    case "aurum":
      return {
        fg: "#241a08",
        mut: "rgba(36,26,8,0.16)",
        label: "#6b5c33",
        grid: "rgba(36,26,8,0.14)",
        select: "#241a08",
        tier: { Bronze: "#7d521e", Silver: "#55606e", Gold: "#8a6d1c" },
        edge: 0x2e2413,
      };
    case "abyss":
      return {
        fg: "#D9EFE9",
        mut: "rgba(217,239,233,0.12)",
        label: "#7A8F8B",
        grid: "rgba(217,239,233,0.12)",
        select: "#D9EFE9",
        tier: { Bronze: "#d79763", Silver: "#a9c3d4", Gold: "#ffd166" },
        edge: 0xd9efe9,
      };
    case "ichor":
      return {
        fg: "#ECDFC8",
        mut: "rgba(236,223,200,0.12)",
        label: "#8A7A5C",
        grid: "rgba(236,223,200,0.12)",
        select: "#ECDFC8",
        tier: { Bronze: "#d79763", Silver: "#c9c3bb", Gold: "#ffd166" },
        edge: 0xecdfc8,
      };
    case "hazard":
      return {
        fg: "#141414",
        mut: "rgba(20,20,20,0.16)",
        label: "#55554C",
        grid: "rgba(20,20,20,0.13)",
        select: "#141414",
        tier: { Bronze: "#7a4a1c", Silver: "#4e5a68", Gold: "#8a6d1c" },
        edge: 0x232323,
      };
    case "receipt":
      return {
        fg: "#111111",
        mut: "rgba(17,17,17,0.16)",
        label: "#555555",
        grid: "rgba(17,17,17,0.12)",
        select: "#111111",
        tier: { Bronze: "#7a4a1c", Silver: "#4e5a68", Gold: "#8a6d1c" },
        edge: 0x222222,
      };
    case "phosphor":
      return {
        fg: "#B8F0C0",
        mut: "rgba(184,240,192,0.12)",
        label: "#5F8A6B",
        grid: "rgba(184,240,192,0.12)",
        select: "#B8F0C0",
        tier: { Bronze: "#d79763", Silver: "#a9c3d4", Gold: "#ffd166" },
        edge: 0xb8f0c0,
      };
    case "pcb":
      return {
        fg: "#F4F7F2",
        mut: "rgba(244,247,242,0.12)",
        label: "#7FA08F",
        grid: "rgba(244,247,242,0.12)",
        select: "#F4F7F2",
        tier: { Bronze: "#d08a4e", Silver: "#c3cad2", Gold: "#e8c85a" },
        edge: 0xf4f7f2,
      };
    case "chart":
      return {
        fg: "#2B1F10",
        mut: "rgba(43,31,16,0.16)",
        label: "#6B5A38",
        grid: "rgba(43,31,16,0.14)",
        select: "#2B1F10",
        tier: { Bronze: "#7d521e", Silver: "#55606e", Gold: "#8a6d1c" },
        edge: 0x2b1f10,
      };
    case "verdigris":
      return {
        fg: "#E8DCC3",
        mut: "rgba(232,220,195,0.12)",
        label: "#8A7A5C",
        grid: "rgba(232,220,195,0.12)",
        select: "#E8DCC3",
        tier: { Bronze: "#b87333", Silver: "#a9b3ba", Gold: "#d4a437" },
        edge: 0xe8dcc3,
      };
    case "velvet":
      return {
        fg: "#ECE4D8",
        mut: "rgba(236,228,216,0.12)",
        label: "#8A7D68",
        grid: "rgba(236,228,216,0.12)",
        select: "#ECE4D8",
        tier: { Bronze: "#c98f4e", Silver: "#b9b3c9", Gold: "#c9a227" },
        edge: 0xece4d8,
      };
    case "mission":
      return {
        fg: "#FFB000",
        mut: "rgba(255,176,0,0.16)",
        label: "#8A6D1F",
        grid: "rgba(255,176,0,0.14)",
        select: "#FFB000",
        tier: { Bronze: "#c98f4e", Silver: "#9fb3c9", Gold: "#ffd166" },
        edge: 0xffb000,
      };
    case "drafting":
      return {
        fg: "#1A2333",
        mut: "rgba(26,35,51,0.16)",
        label: "#55606E",
        grid: "rgba(26,35,51,0.13)",
        select: "#1A2333",
        tier: { Bronze: "#7a4a1c", Silver: "#475569", Gold: "#8a6d1c" },
        edge: 0x1a2333,
      };
    case "copper":
      return {
        fg: "#221A12",
        mut: "rgba(34,26,18,0.16)",
        label: "#6B5C44",
        grid: "rgba(34,26,18,0.14)",
        select: "#221A12",
        tier: { Bronze: "#8a5a24", Silver: "#55606e", Gold: "#8a6d1c" },
        edge: 0x221a12,
      };
    case "ticker":
      return {
        fg: "#141414",
        mut: "rgba(20,20,20,0.16)",
        label: "#55554C",
        grid: "rgba(20,20,20,0.13)",
        select: "#141414",
        tier: { Bronze: "#7a4a1c", Silver: "#4e5a68", Gold: "#8a6d1c" },
        edge: 0x232323,
      };
    case "switchboard":
      return {
        fg: "#ECDFC8",
        mut: "rgba(236,223,200,0.12)",
        label: "#8A7A5C",
        grid: "rgba(236,223,200,0.12)",
        select: "#ECDFC8",
        tier: { Bronze: "#d08a4e", Silver: "#c9c3bb", Gold: "#ffd166" },
        edge: 0xecdfc8,
      };
    case "hologram":
      return {
        fg: "#E8ECF4",
        mut: "rgba(232,236,244,0.12)",
        label: "#7E8AA3",
        grid: "rgba(232,236,244,0.12)",
        select: "#E8ECF4",
        tier: { Bronze: "#d08a4e", Silver: "#b9c3d4", Gold: "#e8c85a" },
        edge: 0xe8ecf4,
      };
    case "marble":
      return {
        fg: "#1C1A17",
        mut: "rgba(28,26,23,0.16)",
        label: "#6B645A",
        grid: "rgba(28,26,23,0.12)",
        select: "#1C1A17",
        tier: { Bronze: "#7a4a1c", Silver: "#4e5a68", Gold: "#8a6d1c" },
        edge: 0x1c1a17,
      };
    case "cleanroom":
      return {
        fg: "#161309",
        mut: "rgba(22,19,9,0.16)",
        label: "#5C5238",
        grid: "rgba(22,19,9,0.13)",
        select: "#161309",
        tier: { Bronze: "#8C5E24", Silver: "#4B5B6B", Gold: "#947614" },
        edge: 0x241f12,
      };
    case "flir":
      return {
        fg: "#F5F3FF",
        mut: "rgba(245,243,255,0.12)",
        label: "#C084FC",
        grid: "rgba(224,86,253,0.15)",
        select: "#FFE600",
        tier: { Bronze: "#E056FD", Silver: "#22D3EE", Gold: "#FFE600" },
        edge: 0xe056fd,
      };
    case "quench":
      return {
        fg: "#E6EDF2",
        mut: "rgba(230,237,242,0.12)",
        label: "#8CA0B0",
        grid: "rgba(37,137,216,0.14)",
        select: "#2589D8",
        tier: { Bronze: "#C67838", Silver: "#6E889D", Gold: "#E5C07B" },
        edge: 0x2589d8,
      };
    case "corten":
      return {
        fg: "#261C14",
        mut: "rgba(38,28,20,0.16)",
        label: "#5C4E42",
        grid: "rgba(38,28,20,0.14)",
        select: "#261C14",
        tier: { Bronze: "#8C4318", Silver: "#4F5D6B", Gold: "#8E6B15" },
        edge: 0x261c14,
      };
    case "lemnia":
      return {
        fg: "#2A1B14",
        mut: "rgba(42,27,20,0.16)",
        label: "#6E5345",
        grid: "rgba(42,27,20,0.14)",
        select: "#2A1B14",
        tier: { Bronze: "#9E4822", Silver: "#566472", Gold: "#B45309" },
        edge: 0x2a1b14,
      };
    case "light":
    default:
      return {
        fg: "#141312",
        mut: "rgba(20,19,18,0.16)",
        label: "#595248",
        grid: "rgba(20,19,18,0.12)",
        select: "#141312",
        tier: { Bronze: "#9a5323", Silver: "#475569", Gold: "#b47818" },
        edge: 0x332f2b,
      };
  }
}

/** Read the active theme from the DOM (for canvas code outside the React tree). */
export function activeTheme(): Theme {
  if (typeof document === "undefined") return "light";
  const v = document.documentElement.getAttribute("data-theme");
  return isValidTheme(v) ? v : "light";
}
