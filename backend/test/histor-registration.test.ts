import { describe, expect, it } from "bun:test";
import {
  buildAgentUriWithWitnessKey,
  decodeAgentMetadata,
  parseWitnessKeyFromAgentUri,
} from "@heph/anamnesis";
import { machineRegistryAbi } from "@heph/shared/contracts";
import { encodeAbiParameters, encodeEventTopics, type Address, type Hex } from "viem";
import { createHistorRoute } from "../src/routes/histor";
import {
  verifyWitnessRegistration,
  type WitnessChainReader,
} from "../src/services/histor-registration";
import { WitnessRegistrationSupersededError } from "../src/services/histor-witness";

const REGISTRY = `0x${"45".repeat(20)}` as Address;
const MACHINE = `0x${"3d".repeat(32)}` as Hex;
const TX = `0x${"ab".repeat(32)}` as Hex;
const OPERATOR = `0x${"11".repeat(20)}` as Address;
const SESSION = `0x${"22".repeat(20)}` as Address;
const ACCOUNT = `0x${"33".repeat(20)}` as Address;
const WITNESS = `0x${"aa".repeat(20)}` as Address;
const OTHER_WITNESS = `0x${"bb".repeat(20)}` as Address;

const METADATA = {
  name: "HEPH-REF-001",
  label: "Reference Device · Delivery Robot",
  memory: { protocol: "heph-anamnesis-v1" },
};

function uriLog(uri: string, options: { machine?: Hex; address?: Address } = {}) {
  return {
    address: options.address ?? REGISTRY,
    topics: encodeEventTopics({
      abi: machineRegistryAbi,
      eventName: "AgentUriUpdated",
      args: { agentId: options.machine ?? MACHINE },
    }) as Hex[],
    data: encodeAbiParameters([{ type: "string" }], [uri]),
  };
}

function chainWith(overrides: {
  logs?: ReturnType<typeof uriLog>[];
  currentUri?: string;
  status?: "success" | "reverted";
  missing?: boolean;
  chainId?: number;
}): WitnessChainReader {
  const uri = buildAgentUriWithWitnessKey(METADATA, WITNESS);
  return {
    getChainId: async () => overrides.chainId ?? 4663,
    getReceipt: async () =>
      overrides.missing
        ? null
        : {
            status: overrides.status ?? "success",
            blockNumber: 120n,
            logs: overrides.logs ?? [uriLog(uri)],
          },
    getBlockTimestamp: async () => 1_795_800_000,
    getAgentUri: async () => overrides.currentUri ?? uri,
    getMachineKeys: async () => ({ operator: OPERATOR, signer: SESSION, account: ACCOUNT }),
  };
}

const verify = (chain: WitnessChainReader) =>
  verifyWitnessRegistration({
    chain,
    chainId: 4663,
    machineRegistry: REGISTRY,
    machineId: MACHINE,
    txHash: TX,
  });

describe("witness key in ERC-8004 metadata", () => {
  it("keeps the existing metadata, including non-ASCII text", () => {
    const uri = buildAgentUriWithWitnessKey(METADATA, WITNESS);
    expect(uri.startsWith("data:application/json;base64,")).toBe(true);
    expect(decodeAgentMetadata(uri)).toEqual({ ...METADATA, heph: { witnessKey: WITNESS } });
    expect(parseWitnessKeyFromAgentUri(uri)).toBe(WITNESS);
  });

  it("replaces only the witness key on rotation", () => {
    const first = buildAgentUriWithWitnessKey({ ...METADATA, heph: { note: 1 } }, WITNESS);
    const second = buildAgentUriWithWitnessKey(decodeAgentMetadata(first)!, OTHER_WITNESS);
    expect(decodeAgentMetadata(second)?.heph).toEqual({ note: 1, witnessKey: OTHER_WITNESS });
  });

  it("ignores web URIs, malformed data and unusable keys", () => {
    const encode = (value: unknown) =>
      `data:application/json;base64,${Buffer.from(JSON.stringify(value)).toString("base64")}`;
    for (const uri of [
      "",
      "https://example.com/agent.json",
      "data:application/json;base64,@@@",
      encode([1, 2]),
      encode({ heph: { witnessKey: "0x1234" } }),
      encode({ heph: { witnessKey: `0x${"0".repeat(40)}` } }),
      `data:application/json;base64,${"A".repeat(9000)}`,
    ]) {
      expect(parseWitnessKeyFromAgentUri(uri)).toBeNull();
    }
  });
});

describe("verifying a registration transaction", () => {
  it("accepts the operator's current registration", async () => {
    expect(await verify(chainWith({}))).toEqual({
      ok: true,
      witnessAddress: WITNESS,
      registeredBlock: 120,
      registeredAt: 1_795_800_000,
    });
  });

  it("rejects unknown, reverted and wrong-chain transactions", async () => {
    expect(await verify(chainWith({ missing: true }))).toMatchObject({ code: "TX_NOT_FOUND" });
    expect(await verify(chainWith({ status: "reverted" }))).toMatchObject({ code: "TX_FAILED" });
    expect(await verify(chainWith({ chainId: 1 }))).toMatchObject({ code: "CHAIN_MISMATCH" });
  });

  it("ignores events from other contracts or machines", async () => {
    const uri = buildAgentUriWithWitnessKey(METADATA, WITNESS);
    for (const logs of [
      [uriLog(uri, { address: `0x${"99".repeat(20)}` })],
      [uriLog(uri, { machine: `0x${"4a".repeat(32)}` })],
      [],
    ]) {
      expect(await verify(chainWith({ logs }))).toMatchObject({ code: "NOT_A_REGISTRATION" });
    }
  });

  it("requires a data: URI carrying a witness key", async () => {
    const result = await verify(chainWith({ logs: [uriLog("https://example.com/a.json")] }));
    expect(result).toMatchObject({ code: "NO_WITNESS_KEY_IN_URI" });
  });

  it("rejects an old transaction after the key was rotated or removed", async () => {
    for (const currentUri of [
      buildAgentUriWithWitnessKey(METADATA, OTHER_WITNESS),
      "https://example.com/a.json",
    ]) {
      expect(await verify(chainWith({ currentUri }))).toMatchObject({
        status: 409,
        code: "REGISTRATION_SUPERSEDED",
      });
    }
  });

  it("requires a witness key separate from operator, session and account keys", async () => {
    for (const key of [OPERATOR, SESSION, ACCOUNT]) {
      const uri = buildAgentUriWithWitnessKey(METADATA, key);
      const result = await verify(chainWith({ logs: [uriLog(uri)], currentUri: uri }));
      expect(result).toMatchObject({ code: "WITNESS_KEY_NOT_SEPARATE" });
    }
  });
});

describe("POST /witness-key", () => {
  const sourceRef = `0x${"cd".repeat(32)}` as Hex;
  const post = (route: ReturnType<typeof createHistorRoute>, body: unknown) =>
    route.request("/witness-key", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  const routeWith = (
    register: NonNullable<
      NonNullable<Parameters<typeof createHistorRoute>[0]>["registration"]
    >["register"],
    chain: WitnessChainReader = chainWith({}),
  ) => {
    process.env.CHAIN_ID = "4663";
    return createHistorRoute({ registration: { chain, machineRegistry: REGISTRY, register } });
  };

  const previousChainId = process.env.CHAIN_ID;
  const restore = () => {
    process.env.CHAIN_ID = previousChainId;
  };

  it("returns 201 for a new key and 200 when it is already registered", async () => {
    for (const [status, http] of [
      ["registered", 201],
      ["already_registered", 200],
    ] as const) {
      const route = routeWith(async () => ({ status, sourceRef }));
      const res = await post(route, { machineId: MACHINE, txHash: TX });
      expect(res.status).toBe(http);
      expect((await res.json()).data.witnessAddress).toBe(WITNESS);
    }
    restore();
  });

  it("maps a superseded registration to 409 and storage or RPC failures to 503", async () => {
    const superseded = routeWith(async () => {
      throw new WitnessRegistrationSupersededError();
    });
    expect((await post(superseded, { machineId: MACHINE, txHash: TX })).status).toBe(409);

    const broken = routeWith(async () => ({ status: "registered", sourceRef }), {
      ...chainWith({}),
      getReceipt: async () => {
        throw new Error("rpc down");
      },
    });
    expect((await post(broken, { machineId: MACHINE, txHash: TX })).status).toBe(503);
    restore();
  });

  it("rejects malformed requests without touching the chain", async () => {
    let reads = 0;
    const route = routeWith(async () => ({ status: "registered", sourceRef }), {
      ...chainWith({}),
      getChainId: async () => {
        reads++;
        return 4663;
      },
    });
    for (const body of [{}, { machineId: MACHINE }, { machineId: "x", txHash: TX }, null]) {
      expect((await post(route, body)).status).toBe(400);
    }
    expect(reads).toBe(0);
    restore();
  });
});
