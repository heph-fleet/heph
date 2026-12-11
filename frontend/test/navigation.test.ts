import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { NAV_ENTRIES, isNavActive, navEntries } from "../src/lib/navigation";

const links = NAV_ENTRIES.flatMap((entry) => (entry.kind === "group" ? entry.items : [entry]));
const app = join(import.meta.dir, "..", "src", "app");

describe("header navigation", () => {
  test("every entry leads to a page that exists", () => {
    for (const { href } of links) {
      const path = href.split("#")[0];
      expect({ href, found: existsSync(join(app, path, "page.tsx")) }).toEqual({
        href,
        found: true,
      });
    }
  });

  test("lists each page once", () => {
    expect(new Set(links.map((link) => link.href)).size).toBe(links.length);
  });

  test("keeps private and closed pages out", () => {
    for (const { href } of links) {
      expect(href).not.toMatch(/^\/(admin|demo|campaign)/);
    }
  });

  test("lists Bazaar only when it is switched on", () => {
    const hrefs = (on: boolean) =>
      navEntries(on).flatMap((entry) =>
        entry.kind === "group" ? entry.items.map((item) => item.href) : [entry.href],
      );
    expect(hrefs(false)).not.toContain("/bazaar");
    expect(hrefs(true)).toContain("/bazaar");
    expect(existsSync(join(app, "/bazaar", "page.tsx"))).toBe(true);
  });

  test("marks the current page and the pages below it", () => {
    expect(isNavActive("/passport", "/passport/heph-sim-001")).toBe(true);
    expect(isNavActive("/passport", "/machines/1")).toBe(true);
    expect(isNavActive("/docs", "/docs/contracts")).toBe(true);
    expect(isNavActive("/stake", "/staking")).toBe(false);
    expect(isNavActive("/#rules", "/")).toBe(false);
  });
});
