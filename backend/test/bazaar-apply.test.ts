/** Bazaar vendor applications: they reach the team and are never public (Z11). */
import { describe, expect, it } from "bun:test";
import { createBazaarRoute } from "../src/routes/bazaar";
import type { ApplicationStore, BazaarApplication } from "../src/services/bazaar-applications";

const good = {
  projectName: "Example",
  website: "https://example.com",
  xHandle: "",
  contact: "team@example.com",
  service: "Weather data for robots",
  price: "0.01 USDG per request",
  payAddress: "0x1111111111111111111111111111111111111111",
  payMode: "TOPUP_CONTRACT",
  smartAccountTransfer: true,
  erc1271: false,
  stopKeyApi: false,
  captchaToken: "pass",
};

function setup() {
  const saved: BazaarApplication[] = [];
  const store: ApplicationStore = {
    add: async (application) => `app-${saved.push(application)}`,
    list: async () => saved.map((a, i) => ({ ...a, id: `app-${i + 1}`, createdAt: "now" })),
  };
  const route = createBazaarRoute({ store, captcha: async (token) => token === "pass" });
  const apply = (body: unknown) =>
    route.request("/apply", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  return { saved, route, apply };
}

describe("bazaar applications", () => {
  it("stores a complete application without the captcha token", async () => {
    const { saved, apply } = setup();
    expect((await apply(good)).status).toBe(200);
    expect(saved).toHaveLength(1);
    expect(saved[0]).not.toHaveProperty("captchaToken");
  });

  it("refuses a failed captcha and bad fields", async () => {
    const { saved, apply } = setup();
    expect((await apply({ ...good, captchaToken: "no" })).status).toBe(400);
    for (const change of [
      { website: "http://example.com" },
      { payAddress: "0x12" },
      { payMode: "X402_RAIL" },
      { projectName: "" },
    ]) {
      expect((await apply({ ...good, ...change })).status).toBe(400);
    }
    expect(saved).toHaveLength(0);
  });

  it("limits repeated requests", async () => {
    const { apply } = setup();
    for (let i = 0; i < 5; i++) await apply(good);
    expect((await apply(good)).status).toBe(429);
  });

  it("shows the list to the team only", async () => {
    const { route, apply } = setup();
    await apply(good);
    expect((await route.request("/applications")).status).toBe(401);
    expect((await route.request("/applications", { headers: { "x-admin-key": "x" } })).status).toBe(
      401,
    );
  });
});
