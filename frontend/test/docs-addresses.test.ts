import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (path: string) => readFileSync(join(import.meta.dir, "../src", path), "utf8");

describe("public docs addresses", () => {
  it("takes the USDG address from the shared SSOT", () => {
    const view = read("components/docs/QuickstartView.tsx");
    expect(view).toContain('findContractAddress(4663, "USDG")');
    expect(view.toLowerCase()).not.toContain("0x2c04e84b");
  });

  it("shows the Sentinel module from the SSOT and no placeholder key", () => {
    const page = read("app/docs/page.tsx");
    expect(page).toContain('findContractAddress(4663, "SentinelGuardianModule")');
    expect(page).not.toContain("0x5555555555555555555555555555555555555555");
    expect(page.toLowerCase()).not.toContain("0x45a173603b6b71b307ccf709bd0fb0723f715b31");
  });
});
