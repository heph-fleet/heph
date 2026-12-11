/** The header menu. Private pages and closed programs stay out of this list. */
export type NavIconName =
  | "rules"
  | "tiers"
  | "anamnesis"
  | "map"
  | "passport"
  | "fleet"
  | "simulator"
  | "bazaar"
  | "token"
  | "stake"
  | "burn"
  | "partners"
  | "docs"
  | "roadmap"
  | "changelog"
  | "stats"
  | "legal";

export interface NavItem {
  href: string;
  label: string;
  hint: string;
  icon: NavIconName;
}

export type NavEntry =
  | { kind: "group"; id: string; label: string; items: NavItem[] }
  | { kind: "link"; href: string; label: string; icon: NavIconName };

export const NAV_ENTRIES: NavEntry[] = [
  {
    kind: "group",
    id: "protocol",
    label: "Protocol",
    items: [
      { href: "/#rules", label: "Rules", hint: "Checks before a payment", icon: "rules" },
      { href: "/#tiers", label: "Tiers", hint: "Forge tiers and fees", icon: "tiers" },
      { href: "/anamnesis", label: "Anamnesis", hint: "Machine memory", icon: "anamnesis" },
    ],
  },
  {
    kind: "group",
    id: "machines",
    label: "Machines",
    items: [
      { href: "/map", label: "Map", hint: "Machines on the network", icon: "map" },
      { href: "/passport", label: "Passport", hint: "Identity of a machine", icon: "passport" },
      { href: "/fleet", label: "Fleet Pro", hint: "Operator dashboard", icon: "fleet" },
      { href: "/sim", label: "Simulator", hint: "Drive a virtual robot", icon: "simulator" },
    ],
  },
  {
    kind: "group",
    id: "token",
    label: "$HEPH",
    items: [
      { href: "/token", label: "Token", hint: "Supply and contract", icon: "token" },
      { href: "/stake", label: "Stake", hint: "Staking and tiers", icon: "stake" },
      { href: "/burn", label: "Burn", hint: "Burn tracker", icon: "burn" },
    ],
  },
  { kind: "link", href: "/partners", label: "Partners", icon: "partners" },
  {
    kind: "group",
    id: "resources",
    label: "Resources",
    items: [
      { href: "/docs", label: "Docs", hint: "Guides and contracts", icon: "docs" },
      { href: "/roadmap", label: "Roadmap", hint: "What comes next", icon: "roadmap" },
      { href: "/changelog", label: "Changelog", hint: "What has shipped", icon: "changelog" },
      { href: "/legal", label: "Legal", hint: "Terms and privacy", icon: "legal" },
    ],
  },
];

/** The menu of this build: Bazaar and Stats are listed only once their pages are switched on. */
export function navEntries(bazaar: boolean, stats = false): NavEntry[] {
  const bazaarItem: NavItem = {
    href: "/bazaar",
    label: "Bazaar",
    hint: "Where machines shop",
    icon: "bazaar",
  };
  const statsItem: NavItem = {
    href: "/stats",
    label: "Stats",
    hint: "HEPH in numbers",
    icon: "stats",
  };
  return NAV_ENTRIES.map((entry) => {
    if (entry.kind !== "group") return entry;
    if (bazaar && entry.id === "machines") return { ...entry, items: [...entry.items, bazaarItem] };
    if (stats && entry.id === "resources") {
      const at = entry.items.findIndex((item) => item.href === "/changelog") + 1;
      return {
        ...entry,
        items: [...entry.items.slice(0, at), statsItem, ...entry.items.slice(at)],
      };
    }
    return entry;
  });
}

/** True when the visitor is on this page or on a page below it. Home anchors never match. */
export function isNavActive(href: string, pathname: string): boolean {
  if (href.includes("#")) return false;
  const under = (base: string) => pathname === base || pathname.startsWith(`${base}/`);
  return under(href) || (href === "/passport" && under("/machines"));
}
