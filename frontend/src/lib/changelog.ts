import { getExplorerBaseUrl } from "@heph/shared/chains";
import { findContractAddress } from "@heph/shared/contracts";
import { releases, type Release } from "@heph/shared/roadmap";

export const SITE_URL = "https://www.hephfleet.tech";
export const RSS_PATH = "/changelog/rss.xml";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const CHAIN_NAMES: Record<number, string> = { 4663: "Robinhood Chain", 42161: "Arbitrum One" };

export function chainName(chainId: number): string {
  return CHAIN_NAMES[chainId] ?? `Chain ${chainId}`;
}

export function explorerLink(chainId: number, kind: "tx" | "address", value: string): string {
  return `${getExplorerBaseUrl(chainId)}/${kind}/${value}`;
}

/** "v1.5" becomes "v1-5", the permanent anchor of an entry. */
export function releaseAnchor(version: string): string {
  return version.replace(/\./g, "-");
}

export function releaseUrl(release: Release): string {
  return `${SITE_URL}/changelog#${releaseAnchor(release.version)}`;
}

/** "2026-11-25" becomes "25 Nov 2026". */
export function formatReleaseDate(isoDate: string): string {
  const [year, month, day] = isoDate.split("-");
  return `${day} ${MONTHS[Number(month) - 1]} ${year}`;
}

export interface ResolvedContract {
  name: string;
  chainId: number;
  address: string;
  deployTx: string;
}

/** Addresses come from the shared SSOT; a missing one fails the build. */
export function resolveContracts(release: Release): ResolvedContract[] {
  return release.contracts.map((contract) => {
    const address = findContractAddress(contract.chainId, contract.name);
    if (!address) {
      throw new Error(`Release ${release.version}: no address for ${contract.name}`);
    }
    return { ...contract, address };
  });
}

/** "0xcce3e5f1…4c14": the full value stays available through copy and the explorer link. */
export function shortHex(value: string): string {
  return value.length > 14 ? `${value.slice(0, 8)}…${value.slice(-4)}` : value;
}

export function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/** Chains touched by a release, in order of appearance. */
export function releaseChains(release: Release): number[] {
  return [...new Set([...release.contracts, ...release.proofs].map((item) => item.chainId))];
}

const CONTRACT_PURPOSES: Record<string, string> = {
  AnamnesisAnchor: "Stores the Merkle root of each epoch of machine memory records.",
  MachineRegistry: "The onchain source of truth for machine identity.",
  HephAccountFactory: "Deploys machine accounts at deterministic addresses.",
  HephAccountFactoryV3: "Deploys machine accounts with a separate payment limit for each vendor.",
  HireRegistry: "Lists hire offers and the machines allowed to take part.",
  HireEscrow:
    "Holds the payment for a hire until the result matches, a refund is due, or a dispute is resolved.",
  HephPaymaster: "ERC-4337 paymaster that covers machine gas from USDG credit.",
  SurplusSweeper: "Automates the transfer of surplus machine revenue.",
  PassportBroadcaster: "Sends Machine Passport state to other chains through LayerZero V2.",
  PassportMirror: "Keeps a read-only copy of Machine Passport state on the destination chain.",
  SentinelGuardianModule: "Freeze-only guardian module for machines that opt in.",
};

export function contractPurpose(name: string): string {
  return CONTRACT_PURPOSES[name] ?? "";
}

/** Newest first, in the order they are listed in the shared config. */
export function listReleases(): Release[] {
  return releases.filter((release) => release.stage === "live");
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function itemDescription(release: Release): string {
  const link = (chainId: number, kind: "tx" | "address", value: string) =>
    `<a href="${explorerLink(chainId, kind, value)}">${value}</a>`;
  const rows = [
    ...resolveContracts(release).map(
      (c) =>
        `<li>${c.name} (${chainName(c.chainId)}): ${link(c.chainId, "address", c.address)}, deploy tx ${link(c.chainId, "tx", c.deployTx)}</li>`,
    ),
    ...release.proofs.map(
      (p) => `<li>${p.label} (${chainName(p.chainId)}): ${link(p.chainId, "tx", p.tx)}</li>`,
    ),
  ];
  const corrections = (release.corrections ?? []).map((note) => `<p>${escapeXml(note)}</p>`);
  return `<p>${escapeXml(release.summary)}</p><ul>${rows.join("")}</ul>${corrections.join("")}`;
}

/** RSS 2.0 feed with one item per release. */
export function buildRssFeed(): string {
  const entries = listReleases();
  const pubDate = (release: Release) => new Date(`${release.releasedAt}T00:00:00Z`).toUTCString();
  const items = entries.map((release) => {
    const url = releaseUrl(release);
    return [
      "    <item>",
      `      <title>${escapeXml(`${release.version} · ${release.name}`)}</title>`,
      `      <link>${url}</link>`,
      `      <guid isPermaLink="true">${url}</guid>`,
      `      <pubDate>${pubDate(release)}</pubDate>`,
      `      <description>${escapeXml(itemDescription(release))}</description>`,
      "    </item>",
    ].join("\n");
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    "  <channel>",
    "    <title>HEPH Changelog</title>",
    `    <link>${SITE_URL}/changelog</link>`,
    "    <description>Every HEPH release, with its onchain source.</description>",
    "    <language>en</language>",
    `    <atom:link href="${SITE_URL}${RSS_PATH}" rel="self" type="application/rss+xml" />`,
    ...(entries[0] ? [`    <lastBuildDate>${pubDate(entries[0])}</lastBuildDate>`] : []),
    ...items,
    "  </channel>",
    "</rss>",
    "",
  ].join("\n");
}
