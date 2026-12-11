import { describe, expect, it } from "bun:test";
import { addresses } from "@heph/shared/contracts";
import { assertValidReleases, releases } from "@heph/shared/roadmap";
import {
  buildRssFeed,
  contractPurpose,
  releaseChains,
  shortHex,
  explorerLink,
  formatReleaseDate,
  listReleases,
  releaseAnchor,
  resolveContracts,
} from "../src/lib/changelog";

describe("release config", () => {
  it("lists v1.0 to v2.1, newest first", () => {
    expect(listReleases().map((r) => r.version)).toEqual([
      "v2.1",
      "v2.0.1",
      "v2.0",
      "v1.8",
      "v1.7",
      "v1.6",
      "v1.5",
      "v1.4",
      "v1.3",
      "v1.2",
      "v1.1",
      "v1.0",
    ]);
    const dates = listReleases().map((r) => r.releasedAt);
    expect([...dates].sort().reverse()).toEqual(dates);
  });

  it("fails clearly when a live release has no date", () => {
    const incomplete = { ...releases[0]!, releasedAt: undefined };
    expect(() => assertValidReleases([incomplete])).toThrow(/v2.1.*releasedAt/);
  });

  it("rejects a release without proof or with a malformed hash", () => {
    expect(() => assertValidReleases([{ ...releases[0]!, contracts: [], proofs: [] }])).toThrow(
      /proof transaction/,
    );
    const broken = { label: "x", chainId: 4663, tx: "0x1234" as `0x${string}` };
    expect(() => assertValidReleases([{ ...releases[0]!, proofs: [broken] }])).toThrow(/32 bytes/);
  });

  it("avoids claims the brief forbids", () => {
    const text = JSON.stringify(releases).toLowerCase();
    for (const word of ["audited", "trustless", "partnership", "first", "price"]) {
      expect(text).not.toContain(word);
    }
  });

  it("resolves contract addresses from the shared SSOT", () => {
    const all = listReleases().flatMap(resolveContracts);
    expect(all).toHaveLength(11);
    expect(all.find((c) => c.name === "HireEscrow")?.address).toBe(addresses["4663"].HireEscrow);
    expect(all.find((c) => c.name === "HephAccountFactoryV3")?.address).toBe(
      addresses["4663"].HephAccountFactoryV3,
    );
    expect(all.find((c) => c.name === "AnamnesisAnchor")?.address).toBe(
      addresses["4663"].AnamnesisAnchor,
    );
    expect(all.find((c) => c.name === "MachineRegistry")?.address).toBe(
      addresses["4663"].MachineRegistry,
    );
    expect(all.find((c) => c.name === "PassportBroadcaster")?.address).toBe(
      addresses["4663"].PassportBroadcaster,
    );
    expect(all.find((c) => c.name === "PassportMirror")?.address).toBe(
      addresses["42161"].PassportMirror,
    );
  });
});

describe("changelog formatting and RSS", () => {
  it("formats dates and anchors", () => {
    expect(formatReleaseDate("2026-11-06")).toBe("06 Nov 2026");
    expect(releaseAnchor("v1.5")).toBe("v1-5");
  });

  it("links each chain to its own explorer", () => {
    expect(explorerLink(4663, "tx", "0xab")).toBe("https://robinhoodchain.blockscout.com/tx/0xab");
    expect(explorerLink(42161, "tx", "0xab")).toBe("https://arbiscan.io/tx/0xab");
  });

  it("shortens hashes and lists the chains of a release", () => {
    expect(shortHex("0xcce3e5f1b86dfed753a7dd9f5d98214524ad4c14")).toBe("0xcce3e5…4c14");
    expect(releaseChains(listReleases().find((r) => r.version === "v1.3")!)).toEqual([4663, 42161]);
  });

  it("describes every listed contract", () => {
    for (const contract of listReleases().flatMap(resolveContracts)) {
      expect(contractPurpose(contract.name)).not.toBe("");
    }
  });

  it("builds one item per release with permalinks and RFC 822 dates", () => {
    const feed = buildRssFeed();
    expect(feed.match(/<item>/g)).toHaveLength(12);
    expect(feed).toContain("<title>v1.5 · Sentinel</title>");
    expect(feed).toContain(
      '<guid isPermaLink="true">https://www.hephfleet.tech/changelog#v1-5</guid>',
    );
    expect(feed).toContain("<pubDate>Wed, 25 Nov 2026 00:00:00 GMT</pubDate>");
    // Descriptions are escaped, so the feed contains no raw HTML.
    expect(feed).not.toContain("<a href");
  });
});
