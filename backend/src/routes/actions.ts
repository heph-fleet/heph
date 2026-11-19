import { Hono, type Context } from "hono";
import { getCookie } from "hono/cookie";
import { type Address, type Hash, type Hex, isHex, padHex, encodeFunctionData } from "viem";
import { findContractAddress, machineRegistryAbi, surplusSweeperAbi } from "@heph/shared/contracts";
import { defaultChain, isPublicChainId } from "@heph/shared/chains";
import { getSessionUser } from "./auth";

const actionsRoute = new Hono();

const chainId = Number(process.env.CHAIN_ID ?? defaultChain.id);

/**
 * Fail-closed SSOT address resolution (RDA-BCK-01).
 * On public chains, a missing address throws an error at boot.
 */
function resolveContractAddress(name: string, localFallback: Address): Address {
  const found = findContractAddress(chainId, name);
  if (found) return found;
  if (isPublicChainId(chainId)) {
    throw new Error(
      `[HEPH] SSOT address "${name}" not found on public chain ${chainId}. ` +
        `Populate shared/contracts/external.ts before running backend on mainnet.`,
    );
  }
  return localFallback;
}

const defaultRegistry = resolveContractAddress(
  "MachineRegistry",
  "0x1111111111111111111111111111111111111111",
);
const defaultUsdg = resolveContractAddress("USDG", "0x2222222222222222222222222222222222222222");
const defaultSweeper = resolveContractAddress(
  "SurplusSweeper",
  "0x7777777777777777777777777777777777777777",
);

function toBytes32(val: string | undefined | null): Hash {
  if (!val || typeof val !== "string" || val.trim() === "" || val.trim() === "0x") {
    return "0x0000000000000000000000000000000000000000000000000000000000000000";
  }
  const trimmed = val.trim();
  if (isHex(trimmed)) {
    if (trimmed.length > 66) {
      return trimmed.slice(0, 66) as Hash;
    }
    return padHex(trimmed as Hex, { size: 32 });
  }
  return "0x0000000000000000000000000000000000000000000000000000000000000000";
}

function checkOperatorAuth(c: Context): string | null {
  const token =
    getCookie(c, "heph_session") ?? c.req.header("Authorization")?.replace(/^Bearer\s+/i, "");
  return getSessionUser(token);
}

/**
 * Prepares registerMachine transaction calldata to be signed by the operator wallet.
 */
actionsRoute.post("/register/prepare", async (c) => {
  const sessionUser = checkOperatorAuth(c);
  if (process.env.NODE_ENV === "production" && !sessionUser) {
    return c.json(
      { error: "Operator authentication session is invalid or expired. Please sign in with SIWE." },
      401,
    );
  }

  const body = await c.req.json<{
    account: Address;
    signer: Address;
    attestationHash?: Hash;
    maxUsdgOutPerSwap?: string;
    dailyUsdgOutCap?: string;
  }>();

  if (!body.account || !body.signer) {
    return c.json({ error: "account and signer parameters are required" }, 400);
  }

  const attestationHash = toBytes32(body.attestationHash);

  const spendPolicy = {
    maxUsdgOutPerSwap: BigInt(body.maxUsdgOutPerSwap ?? "10000000"), // $10 USDG
    dailyUsdgOutCap: BigInt(body.dailyUsdgOutCap ?? "50000000"), // $50 USDG
    enabled: true,
  };

  if (spendPolicy.maxUsdgOutPerSwap > spendPolicy.dailyUsdgOutCap) {
    return c.json({ error: "maxUsdgOutPerSwap cannot exceed dailyUsdgOutCap" }, 400);
  }

  const calldata = encodeFunctionData({
    abi: machineRegistryAbi,
    functionName: "registerMachine",
    args: [body.account, body.signer, attestationHash, spendPolicy],
  });

  const approveCalldata = encodeFunctionData({
    abi: [
      {
        name: "approve",
        type: "function",
        stateMutability: "nonpayable",
        inputs: [
          { name: "spender", type: "address" },
          { name: "amount", type: "uint256" },
        ],
        outputs: [{ name: "", type: "bool" }],
      },
    ],
    functionName: "approve",
    args: [defaultRegistry, 2_000_000n], // $2 USDG machine registration fee (AUDIT-BCK-05)
  });

  return c.json({
    to: defaultRegistry,
    data: calldata,
    value: "0",
    chainId,
    description: "Register Machine Account and session key to MachineRegistry",
    approvalStep: {
      to: defaultUsdg,
      data: approveCalldata,
      value: "0",
      description: "Approve $2 USDG machine registration fee for MachineRegistry",
    },
  });
});

/**
 * Prepares setPolicy transaction calldata to be signed by the operator wallet.
 */
actionsRoute.post("/policy/prepare", async (c) => {
  const sessionUser = checkOperatorAuth(c);
  if (process.env.NODE_ENV === "production" && !sessionUser) {
    return c.json(
      { error: "Operator authentication session is invalid or expired. Please sign in with SIWE." },
      401,
    );
  }

  const body = await c.req.json<{
    machineId: Hash;
    maxUsdgOutPerSwap: string;
    dailyUsdgOutCap: string;
    enabled: boolean;
  }>();

  if (!body.machineId) {
    return c.json({ error: "machineId parameter is required" }, 400);
  }

  const spendPolicy = {
    maxUsdgOutPerSwap: BigInt(body.maxUsdgOutPerSwap),
    dailyUsdgOutCap: BigInt(body.dailyUsdgOutCap),
    enabled: body.enabled,
  };

  if (spendPolicy.maxUsdgOutPerSwap > spendPolicy.dailyUsdgOutCap) {
    return c.json({ error: "maxUsdgOutPerSwap cannot exceed dailyUsdgOutCap" }, 400);
  }

  const calldata = encodeFunctionData({
    abi: machineRegistryAbi,
    functionName: "setPolicy",
    args: [toBytes32(body.machineId), spendPolicy],
  });

  return c.json({
    to: defaultRegistry,
    data: calldata,
    value: "0",
    chainId,
    description: "Update machine Talos Policy spend limits",
  });
});

/**
 * Prepares freeze (kill switch) transaction calldata.
 */
actionsRoute.post("/freeze/prepare", async (c) => {
  const sessionUser = checkOperatorAuth(c);
  if (process.env.NODE_ENV === "production" && !sessionUser) {
    return c.json(
      { error: "Operator authentication session is invalid or expired. Please sign in with SIWE." },
      401,
    );
  }

  const body = await c.req.json<{
    machineId?: Hash;
    freezeFleet?: boolean;
  }>();

  if (body.freezeFleet) {
    const calldata = encodeFunctionData({
      abi: machineRegistryAbi,
      functionName: "freezeFleet",
      args: [],
    });

    return c.json({
      to: defaultRegistry,
      data: calldata,
      value: "0",
      chainId,
      description: "Freeze entire operator fleet (Emergency Kill Switch)",
    });
  }

  if (!body.machineId) {
    return c.json({ error: "machineId parameter is required unless executing freezeFleet" }, 400);
  }

  const calldata = encodeFunctionData({
    abi: machineRegistryAbi,
    functionName: "freezeMachine",
    args: [toBytes32(body.machineId)],
  });

  return c.json({
    to: defaultRegistry,
    data: calldata,
    value: "0",
    chainId,
    description: "Freeze individual machine",
  });
});

/**
 * Prepares unfreeze transaction calldata for a machine or fleet.
 */
actionsRoute.post("/unfreeze/prepare", async (c) => {
  const sessionUser = checkOperatorAuth(c);
  if (process.env.NODE_ENV === "production" && !sessionUser) {
    return c.json(
      { error: "Operator authentication session is invalid or expired. Please sign in with SIWE." },
      401,
    );
  }

  const body = await c.req.json<{
    machineId?: Hash;
    unfreezeFleet?: boolean;
  }>();

  if (body.unfreezeFleet) {
    const calldata = encodeFunctionData({
      abi: machineRegistryAbi,
      functionName: "unfreezeFleet",
      args: [],
    });

    return c.json({
      to: defaultRegistry,
      data: calldata,
      value: "0",
      chainId,
      description: "Unfreeze operator fleet",
    });
  }

  if (!body.machineId) {
    return c.json({ error: "machineId parameter is required unless executing unfreezeFleet" }, 400);
  }

  const calldata = encodeFunctionData({
    abi: machineRegistryAbi,
    functionName: "unfreezeMachine",
    args: [toBytes32(body.machineId)],
  });

  return c.json({
    to: defaultRegistry,
    data: calldata,
    value: "0",
    chainId,
    description: "Unfreeze individual machine",
  });
});

/**
 * Prepares SurplusSweeper configuration calldata to be signed by the operator wallet.
 * Supports per-machine (setMachineConfig) and per-fleet (setFleetConfig) configuration.
 */
actionsRoute.post("/sweeper/prepare", async (c) => {
  const sessionUser = checkOperatorAuth(c);
  if (process.env.NODE_ENV === "production" && !sessionUser) {
    return c.json(
      { error: "Operator authentication session is invalid or expired. Please sign in with SIWE." },
      401,
    );
  }

  const body = await c.req.json<{
    machineId?: Hash;
    token?: Address;
    reserveThreshold?: string;
    destination?: Address;
    enabled?: boolean;
    fleet?: boolean;
  }>();

  if (!body.destination) {
    return c.json({ error: "destination parameter (USDG vault) is required" }, 400);
  }
  if (body.reserveThreshold === undefined) {
    return c.json({ error: "reserveThreshold parameter is required" }, 400);
  }

  const token = body.token ?? defaultUsdg;
  const reserveThreshold = BigInt(body.reserveThreshold);
  const enabled = body.enabled ?? true;

  const calldata =
    body.fleet || !body.machineId
      ? encodeFunctionData({
          abi: surplusSweeperAbi,
          functionName: "setFleetConfig",
          args: [token, reserveThreshold, body.destination, enabled],
        })
      : encodeFunctionData({
          abi: surplusSweeperAbi,
          functionName: "setMachineConfig",
          args: [toBytes32(body.machineId), token, reserveThreshold, body.destination, enabled],
        });

  return c.json({
    to: defaultSweeper,
    data: calldata,
    value: "0",
    chainId,
    description:
      body.fleet || !body.machineId
        ? "Configure SurplusSweeper auto-sweep for fleet level"
        : "Configure SurplusSweeper auto-sweep for a single machine",
  });
});

/**
 * Reads the active SurplusSweeper configuration for one machine.
 */
actionsRoute.get("/sweeper/config", async (c) => {
  const machineId = c.req.query("machineId");
  if (!machineId) {
    return c.json({ error: "machineId parameter is required" }, 400);
  }

  try {
    const { createPublicClient, http } = await import("viem");
    const client = createPublicClient({
      chain: defaultChain,
      transport: http(process.env.RPC_URL),
    });
    const result = (await client.readContract({
      address: defaultSweeper,
      abi: surplusSweeperAbi,
      functionName: "getMachineConfig",
      args: [machineId as Hash],
    })) as unknown as {
      token: Address;
      reserveThreshold: bigint;
      destination: Address;
      enabled: boolean;
    };

    return c.json({
      data: {
        token: result.token,
        reserveThreshold: result.reserveThreshold.toString(),
        destination: result.destination,
        enabled: result.enabled,
      },
    });
  } catch {
    return c.json({ data: null, status: "sweeper_unavailable" });
  }
});

/**
 * Prepares setAssetAllowed calldata to be signed by the operator wallet.
 * One asset per call; the frontend sends them sequentially for an allowlist.
 */
actionsRoute.post("/allowlist/prepare", async (c) => {
  const sessionUser = checkOperatorAuth(c);
  if (process.env.NODE_ENV === "production" && !sessionUser) {
    return c.json(
      { error: "Operator authentication session is invalid or expired. Please sign in with SIWE." },
      401,
    );
  }

  const body = await c.req.json<{
    machineId?: Hash;
    asset?: Address;
    allowed?: boolean;
  }>();

  if (!body.machineId) {
    return c.json({ error: "machineId parameter is required" }, 400);
  }
  if (!body.asset || !/^0x[0-9a-fA-F]{40}$/.test(body.asset)) {
    return c.json({ error: "asset parameter must be a valid ERC-20 address" }, 400);
  }

  const calldata = encodeFunctionData({
    abi: machineRegistryAbi,
    functionName: "setAssetAllowed",
    args: [toBytes32(body.machineId), body.asset, body.allowed ?? true],
  });

  return c.json({
    to: defaultRegistry,
    data: calldata,
    value: "0",
    chainId,
    description: `${body.allowed === false ? "Remove" : "Add"} ${body.asset} to machine asset allowlist`,
  });
});

export default actionsRoute;
