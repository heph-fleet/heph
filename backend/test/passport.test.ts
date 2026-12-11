import { describe, expect, it } from "bun:test";
import {
  ChainMismatchError,
  PassportError,
  createPassportService,
  parsePassportKey,
  parseReferenceConfig,
  sanitizeText,
  type LiveReader,
  type MachineSnapshot,
  type PassportStore,
} from "../src/services/passport";

const NOW = 1_800_000_000;
const ID_REF = `0x${"ab".repeat(32)}`;
const ID_OTHER = `0x${"cd".repeat(32)}`;
const ID_MISSING = `0x${"ef".repeat(32)}`;

function machine(id: string, over: Partial<MachineSnapshot> = {}): MachineSnapshot {
  return {
    machineId: id,
    account: "0x00000000000000000000000000000000000000a1",
    operator: "0x00000000000000000000000000000000000000b2",
    signer: "0x00000000000000000000000000000000000000c3",
    attestationHash: null,
    attestationValid: false,
    tier: 0,
    frozen: false,
    maxUsdgOutPerSwap: "10000000",
    dailyUsdgOutCap: "50000000",
    policyEnabled: true,
    registeredAt: String(NOW - 86_400),
    registeredTx: `0x${"11".repeat(32)}`,
    lastActiveAt: String(NOW - 86_400),
    violations: 1,
    sessionKey: null,
    agentUri: null,
    ...over,
  };
}

function fakeStore(machines: Record<string, MachineSnapshot>): PassportStore & { calls: number } {
  const s = {
    calls: 0,
    async getMachine(id: string) {
      s.calls++;
      return machines[id] ?? null;
    },
    async getHistory() {
      return [];
    },
    async getActivity() {
      return [];
    },
  };
  return s;
}

const config = parseReferenceConfig(
  JSON.stringify([
    { machineId: ID_REF, alias: "heph-ref-001", label: "Reference Device · Delivery Robot" },
  ]),
);

const liveOk: LiveReader = {
  chainId: 4663,
  async read() {
    return {
      chainId: 4663,
      machineFrozen: false,
      fleetFrozen: false,
      usdgBalance: "19200000",
      gasPrepaidUsdg: "0",
      accountDeployed: true,
      usedTodayUsdg: "0",
      hookActive: false,
    };
  },
};

function svc(
  live: LiveReader | null,
  store = fakeStore({ [ID_REF]: machine(ID_REF), [ID_OTHER]: machine(ID_OTHER) }),
) {
  return createPassportService({ store, live, config, chainId: 4663, now: () => NOW });
}

describe("parseReferenceConfig", () => {
  it("accepts empty config", () => {
    expect(parseReferenceConfig(undefined).machines).toEqual([]);
    expect(parseReferenceConfig("  ").machines).toEqual([]);
  });
  it("rejects bad bytes32, alias, duplicates and non-array", () => {
    expect(() => parseReferenceConfig("{}")).toThrow();
    expect(() => parseReferenceConfig("not json")).toThrow();
    expect(() =>
      parseReferenceConfig(JSON.stringify([{ machineId: "0x12", alias: "a", label: "x" }])),
    ).toThrow();
    expect(() =>
      parseReferenceConfig(JSON.stringify([{ machineId: ID_REF, alias: "Bad Alias", label: "x" }])),
    ).toThrow();
    const dup = { machineId: ID_REF, alias: "a", label: "x" };
    expect(() => parseReferenceConfig(JSON.stringify([dup, dup]))).toThrow();
  });
  it("lowercases machineId", () => {
    const c = parseReferenceConfig(
      JSON.stringify([{ machineId: `0x${"AB".repeat(32)}`, alias: "a", label: "x" }]),
    );
    expect(c.machines[0]?.machineId).toBe(ID_REF);
  });
});

describe("parsePassportKey / sanitizeText", () => {
  it("classifies keys", () => {
    expect(parsePassportKey(ID_REF)).toEqual({ kind: "machineId", machineId: ID_REF });
    expect(parsePassportKey("0x00000000000000000000000000000000000000a1")).toEqual({
      kind: "account",
      account: "0x00000000000000000000000000000000000000a1",
    });
    expect(parsePassportKey("heph-ref-001")).toEqual({ kind: "alias", alias: "heph-ref-001" });
    expect(parsePassportKey("../etc/passwd")).toBeNull();
    expect(parsePassportKey("0x12")).toBeNull();
    expect(parsePassportKey("UPPER")).toBeNull();
  });
  it("strips control chars and angle brackets, caps length", () => {
    expect(sanitizeText("<b>hi</b>\n")).toBe("bhi/b");
    expect(sanitizeText("x".repeat(500)).length).toBe(80);
  });
});

describe("createPassportService.get", () => {
  it("marks isReference only from config, never from agentUri/label", async () => {
    const store = fakeStore({
      [ID_OTHER]: machine(ID_OTHER, { agentUri: "Reference Device · fake" }),
    });
    const p = await svc(liveOk, store).get(ID_OTHER);
    expect(p.isReference).toBe(false);
    expect(p.label).toBeNull();
    expect(p.labelSource).toBeNull();
  });

  it("resolves alias to reference passport with live data", async () => {
    const p = await svc(liveOk).get("heph-ref-001");
    expect(p.isReference).toBe(true);
    expect(p.machineId).toBe("heph-ref-001");
    expect(p.machineIdOnchain).toBe(ID_REF);
    expect(p.live).toBe(true);
    expect(p.status.source).toBe("rpc");
    expect(p.balances.usdg).toBe("19200000");
    expect(p.policy.enforcement).toBe("not_enforced");
    expect(p.keyType).toBe("software-unattested");
    expect(p.violationsSelfReported).toBe(true);
  });

  it("reports enforcement=enforced only when hook is active", async () => {
    const hooked: LiveReader = {
      chainId: 4663,
      read: async () => ({ ...(await liveOk.read("", "", "", 0)), hookActive: true }),
    };
    expect((await svc(hooked).get(ID_REF)).policy.enforcement).toBe("enforced");
  });

  it("falls back to indexer honestly when RPC fails", async () => {
    const down: LiveReader = {
      chainId: 4663,
      read: async () => {
        throw new Error("rpc down");
      },
    };
    const p = await svc(down).get(ID_REF);
    expect(p.live).toBe(false);
    expect(p.status.source).toBe("indexer");
    expect(p.balances.usdg).toBeNull();
    expect(p.policy.usedTodayUsdg).toBeNull();
    expect(p.policy.enforcement).toBe("unknown");
  });

  it("works with no live reader at all", async () => {
    const p = await svc(null).get(ID_REF);
    expect(p.live).toBe(false);
    expect(p.smartAccount.deployed).toBeNull();
  });

  it("fails closed with CHAIN_MISMATCH", async () => {
    const wrong: LiveReader = {
      chainId: 1,
      read: async () => ({ ...(await liveOk.read("", "", "", 0)), chainId: 1 }),
    };
    await expect(svc(wrong).get(ID_REF)).rejects.toMatchObject({
      status: 503,
      code: "CHAIN_MISMATCH",
    });
    expect(new ChainMismatchError(4663, 1).message).toContain("4663");
  });

  it("uses RPC freeze over stale indexer value", async () => {
    const store = fakeStore({ [ID_REF]: machine(ID_REF, { frozen: false }) });
    const frozen: LiveReader = {
      chainId: 4663,
      read: async () => ({ ...(await liveOk.read("", "", "", 0)), machineFrozen: true }),
    };
    expect((await svc(frozen, store).get(ID_REF)).status.machineFrozen).toBe(true);
  });

  it("returns 400 for invalid id, 404 for unknown alias and unregistered machine", async () => {
    await expect(svc(null).get("nope!")).rejects.toMatchObject({ status: 400 });
    await expect(svc(null).get("no-such-alias")).rejects.toMatchObject({ status: 404 });
    await expect(svc(null).get(ID_MISSING)).rejects.toMatchObject({ status: 404 });
    expect(new PassportError(404, "X", "m")).toBeInstanceOf(Error);
  });

  it("503 when indexer throws", async () => {
    const broken: PassportStore = {
      getMachine: async () => {
        throw new Error("db");
      },
      getHistory: async () => [],
      getActivity: async () => [],
    };
    await expect(svc(null, broken).get(ID_REF)).rejects.toMatchObject({
      status: 503,
      code: "INDEXER_UNAVAILABLE",
    });
  });

  it("caches indexer snapshot but not the live read", async () => {
    const store = fakeStore({ [ID_REF]: machine(ID_REF) });
    let reads = 0;
    const live: LiveReader = {
      chainId: 4663,
      read: async () => {
        reads++;
        return liveOk.read("", "", "", 0);
      },
    };
    const s = svc(live, store);
    await s.get(ID_REF);
    await s.get(ID_REF);
    expect(store.calls).toBe(1);
    expect(reads).toBe(2);
  });

  it("computes resetsAt at next UTC midnight", async () => {
    const p = await svc(null).get(ID_REF);
    expect(p.policy.resetsAt).toBe((Math.floor(NOW / 86_400) + 1) * 86_400);
  });
});

describe("contract with the frontend (frontend/src/lib/passport-server.ts PassportData)", () => {
  // If the backend changes/removes any of these paths, the Passport page breaks silently.
  const FRONTEND_READS = [
    "machineIdOnchain",
    "alias",
    "label",
    "isReference",
    "operator",
    "smartAccount.address",
    "smartAccount.deployed",
    "keyType",
    "signer",
    "sessionKey",
    "attestation.hash",
    "attestation.valid",
    "registeredAt.timestamp",
    "registeredAt.txHash",
    "policy.dailyCapUsdg",
    "policy.perTxCapUsdg",
    "policy.usedTodayUsdg",
    "policy.resetsAt",
    "policy.declared",
    "policy.enforcement",
    "status.machineFrozen",
    "status.fleetFrozen",
    "status.source",
    "balances.usdg",
    "balances.gasPrepaidUsdg",
    "tier",
    "violations",
    "history",
    "chainId",
    "live",
    "updatedAt",
  ];
  it("exposes every field the frontend reads", async () => {
    const p = (await svc(liveOk).get(ID_REF)) as unknown as Record<string, unknown>;
    for (const path of FRONTEND_READS) {
      let cur: unknown = p;
      for (const key of path.split(".")) {
        expect(cur !== null && typeof cur === "object" && key in (cur as object)).toBe(true);
        cur = (cur as Record<string, unknown>)[key];
      }
    }
  });
});

describe("createPassportService.list / activity", () => {
  it("lists only curated machines and reports missing ones", async () => {
    const two = parseReferenceConfig(
      JSON.stringify([
        { machineId: ID_REF, alias: "heph-ref-001", label: "A" },
        { machineId: ID_MISSING, alias: "heph-ref-002", label: "B" },
      ]),
    );
    const s = createPassportService({
      store: fakeStore({ [ID_REF]: machine(ID_REF), [ID_OTHER]: machine(ID_OTHER) }),
      live: null,
      config: two,
      chainId: 4663,
      now: () => NOW,
    });
    const out = await s.list();
    expect(out.data.map((p) => p.alias)).toEqual(["heph-ref-001"]);
    expect(out.missing).toEqual(["heph-ref-002"]);
  });

  it("includes indexed machines from store.listMachines alongside reference machines", async () => {
    const s = createPassportService({
      store: {
        getMachine: async (id) =>
          id === ID_REF ? machine(ID_REF) : id === ID_OTHER ? machine(ID_OTHER) : null,
        listMachines: async () => [machine(ID_OTHER)],
        getHistory: async () => [],
        getActivity: async () => [],
      },
      live: null,
      config,
      chainId: 4663,
      now: () => NOW,
    });
    const out = await s.list();
    expect(out.data.length).toBe(2);
    expect(out.data[0]?.machineIdOnchain).toBe(ID_REF);
    expect(out.data[0]?.isReference).toBe(true);
    expect(out.data[1]?.machineIdOnchain).toBe(ID_OTHER);
    expect(out.data[1]?.isReference).toBe(false);
  });

  it("resolves machine by smart account address", async () => {
    const accountAddr = "0x00000000000000000000000000000000000000a1";
    const s = createPassportService({
      store: {
        getMachine: async (id) =>
          id === ID_OTHER ? machine(ID_OTHER, { account: accountAddr }) : null,
        getMachineByAccount: async (acc) =>
          acc === accountAddr ? machine(ID_OTHER, { account: accountAddr }) : null,
        getHistory: async () => [],
        getActivity: async () => [],
      },
      live: null,
      config,
      chainId: 4663,
      now: () => NOW,
    });
    const p = await s.get(accountAddr);
    expect(p.machineIdOnchain).toBe(ID_OTHER);
    expect(p.isReference).toBe(false);
  });

  it("paginates activity with nextCursor", async () => {
    const items = [3, 2, 1].map((t) => ({
      id: `id${t}`,
      kind: "swap" as const,
      timestamp: t,
      txHash: "0x",
      amountUsdg: null,
      counterparty: null,
      actor: null,
      note: null,
    }));
    const store: PassportStore = {
      getMachine: async () => machine(ID_REF),
      getHistory: async () => [],
      getActivity: async (_m, _a, limit) => items.slice(0, limit),
    };
    const s = createPassportService({ store, live: null, config, chainId: 4663, now: () => NOW });
    const out = await s.activity(ID_REF, 2, null);
    expect(out.data.length).toBe(2);
    expect(out.meta.nextCursor).toBe("2|id2");
    const out2 = await s.activity(ID_REF, 5, null);
    expect(out2.meta.nextCursor).toBeNull();
  });

  it("shows a capped account's own limits and payments instead of the registry's", async () => {
    const own: LiveReader = {
      chainId: 4663,
      read: async () => ({
        ...(await liveOk.read("", "", "", 0)),
        accountLimits: { perPaymentUsdg: "50000", dailyUsdg: "150000", paidTodayUsdg: "100000" },
      }),
    };
    const p = await svc(own).get(ID_REF);
    expect(p.policy).toMatchObject({
      dailyCapUsdg: "150000",
      perTxCapUsdg: "50000",
      usedTodayUsdg: "100000",
      enforcement: "account",
    });
  });

  it("integrates settled payments into usedTodayUsdg for Stage 1 M2M payments", async () => {
    const store: PassportStore = {
      getMachine: async () => machine(ID_REF),
      getHistory: async () => [],
      getActivity: async () => [],
      getTodaySettledUsdg: async () => 800_000n, // 0.80 USDG settled today via Facilitator
    };
    const s = createPassportService({ store, live: null, config, chainId: 4663, now: () => NOW });
    const p = await s.get(ID_REF);
    expect(p.policy.usedTodayUsdg).toBe("800000");
  });

  it("returns payment_sent, payment_received, and payment_blocked in activity stream", async () => {
    const items = [
      {
        id: "pay1",
        kind: "payment_sent" as const,
        timestamp: NOW - 50,
        txHash: `0x${"22".repeat(32)}`,
        amountUsdg: "800000",
        counterparty: "0x8e358e4b9135b99e501ba38391076293e7f2457d",
        actor: null,
        note: "Paid 0.80 USDG to HEPH-REF-002",
      },
      {
        id: "pay2",
        kind: "payment_blocked" as const,
        timestamp: NOW - 30,
        txHash: `0x${"00".repeat(32)}`,
        amountUsdg: "15000000",
        counterparty: "0x8e358e4b9135b99e501ba38391076293e7f2457d",
        actor: null,
        note: "Blocked by cap",
      },
      {
        id: "pay3",
        kind: "payment_received" as const,
        timestamp: NOW - 10,
        txHash: `0x${"33".repeat(32)}`,
        amountUsdg: "800000",
        counterparty: "0x5f1d9b02222b3aa48ec81aeb32bf4109ee7f4175",
        actor: null,
        note: "Received 0.80 USDG from HEPH-REF-001",
      },
    ];
    const store: PassportStore = {
      getMachine: async () => machine(ID_REF),
      getHistory: async () => [],
      getActivity: async () => items,
    };
    const s = createPassportService({ store, live: null, config, chainId: 4663, now: () => NOW });
    const res = await s.activity(ID_REF, 10, null);
    expect(res.data.length).toBe(3);
    expect(res.data[0]?.kind).toBe("payment_sent");
    expect(res.data[0]?.note).toBe("Paid 0.80 USDG to HEPH-REF-002");
    expect(res.data[1]?.kind).toBe("payment_blocked");
    expect(res.data[1]?.note).toBe("Blocked by cap");
    expect(res.data[2]?.kind).toBe("payment_received");
    expect(res.data[2]?.note).toBe("Received 0.80 USDG from HEPH-REF-001");
  });
});

describe("Passport agent URI", () => {
  const onchain = `data:application/json;base64,${"e".repeat(600)}`;
  const registered = "https://example.test/agent.json";
  const store = () => fakeStore({ [ID_REF]: machine(ID_REF, { agentUri: registered }) });
  const reader = (agentUri: string | null): LiveReader => ({
    chainId: 4663,
    read: async () => ({
      chainId: 4663,
      machineFrozen: false,
      fleetFrozen: false,
      usdgBalance: "0",
      gasPrepaidUsdg: "0",
      accountDeployed: true,
      usedTodayUsdg: "0",
      hookActive: false,
      agentUri,
    }),
  });
  const uriOf = async (live: LiveReader | null) =>
    (
      await createPassportService({
        store: store(),
        live,
        config,
        chainId: 4663,
        now: () => NOW,
      }).get(ID_REF)
    ).agentUri;

  it("reports the current on-chain URI, whole", async () => {
    expect(await uriOf(reader(onchain))).toBe(onchain);
  });

  it("falls back to the registration URI when the chain cannot be read", async () => {
    expect(await uriOf(reader(null))).toBe(registered);
    expect(await uriOf(null)).toBe(registered);
  });

  it("reports no URI when it was cleared or is oversized", async () => {
    expect(await uriOf(reader(""))).toBeNull();
    expect(await uriOf(reader(`data:${"a".repeat(9000)}`))).toBeNull();
  });
});
