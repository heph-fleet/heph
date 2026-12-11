import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isAutomatedClient, SWARM_BOOT_SCRIPT, SWARM_HERO_FALLBACK_MS } from "../src/lib/swarm";

const chrome =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0 Safari/537.36";

describe("swarm build intro", () => {
  it("animates for people and skips automated clients", () => {
    expect(isAutomatedClient(chrome, false)).toBe(false);
    expect(isAutomatedClient(chrome, true)).toBe(true);
    for (const agent of [
      "Mozilla/5.0 (compatible; Googlebot/2.1)",
      "Mozilla/5.0 HeadlessChrome/138.0",
      "facebookexternalhit/1.1",
      "Twitterbot/1.0",
      "CoinGecko-Crawler",
    ]) {
      expect(isAutomatedClient(agent, false)).toBe(true);
    }
  });

  it("keeps slow fallbacks and no forced instant reveal of the first screen", () => {
    expect(SWARM_HERO_FALLBACK_MS).toBeGreaterThanOrEqual(5_000);
    expect(SWARM_BOOT_SCRIPT).toContain("swarm-off");
    const css = readFileSync(join(import.meta.dir, "../src/index.css"), "utf8");
    expect(css).not.toContain("Header & Hero remain immediately visible");
  });
});
