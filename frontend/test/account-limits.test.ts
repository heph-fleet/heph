/** The policy form is offered only for accounts whose limits are the registry's. */
import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { classifyAccountLimits } from "../src/lib/account-limits";

describe("account limits", () => {
  it("recognises a vendor account, which has no account-wide per-payment limit", () => {
    expect(classifyAccountLimits(false, undefined, 100_000n, 50_000n)).toEqual({
      state: "account",
      perPayment: null,
      daily: 100_000n,
    });
  });

  it("recognises a capped account by its own limits, even zero ones", () => {
    expect(classifyAccountLimits(false, 50_000n, 150_000n)).toEqual({
      state: "account",
      perPayment: 50_000n,
      daily: 150_000n,
    });
    expect(classifyAccountLimits(false, 0n, 0n).state).toBe("account");
  });

  it("waits while reading, and treats an account without them as registry limited", () => {
    expect(classifyAccountLimits(true, undefined, undefined).state).toBe("checking");
    expect(classifyAccountLimits(false, undefined, undefined).state).toBe("registry");
    expect(classifyAccountLimits(false, 1n, undefined).state).toBe("registry");
  });

  it("blocks the policy update on the machine page unless the registry limits it", () => {
    const page = readFileSync(
      join(import.meta.dir, "../src/app/fleet/[machineId]/page.tsx"),
      "utf8",
    );
    expect(page).toContain('if (accountLimits.state !== "registry") return;');
    expect(page).toContain("<AccountLimitsNotice");
  });
});
