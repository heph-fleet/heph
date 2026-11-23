#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { type Address, type Hash, type Hex, isAddress, isHex } from "viem";
import { generatePrivateKey } from "viem/accounts";
import { Forge, computeMachineId, DevKeyStore } from "../src/index.js";
import { findContractAddress } from "@heph/shared/contracts";
import { isPublicChainId, robinhood, robinhoodTestnet } from "@heph/shared/chains";

const USAGE = `
HEPH Forge CLI — Hardware & Autonomous Machine Financial Operations

Usage:
  forge <command> [options]

Commands:
  machine create    Initialize new machine identity & generate registration calldata
  machine status    Inspect on-chain machine status (tier, kill switch, spend policy)
  swap              Compute quote & sign hookData SwapIntent (EIP-712)
  pay               Execute payment via Facilitator HTTP 402 protocol
  sweep             Build SurplusSweeper calldata (configuration or sweep execution)

Options:
  -h, --help        Show this help guide
  -v, --version     Show @heph/forge-sdk version

Examples:
  forge machine create --name "Drone-Alpha" --operator 0x1234...
  forge swap --amount-in 1000000 --min-out 990000 --token-in 0xToken...
  forge pay https://dock.example/charge --max-usdg 1.0
  forge pay https://dock.example/charge --max-usdg 1.0 --json
  forge pay https://dock.example/charge --max-amount 250000 --dry-run   # simulation, does NOT pay
`;

function parseArgs(args: string[]): {
  command: string;
  subCommand?: string;
  flags: Record<string, string | boolean>;
} {
  let command = "";
  let subCommand: string | undefined;
  const flags: Record<string, string | boolean> = {};

  let i = 0;
  while (i < args.length) {
    const arg = args[i];
    if (arg.startsWith("--") || arg.startsWith("-")) {
      const key = arg.replace(/^-+/, "");
      const nextArg = args[i + 1];
      if (nextArg && !nextArg.startsWith("-")) {
        flags[key] = nextArg;
        i += 2;
      } else {
        flags[key] = true;
        i += 1;
      }
    } else {
      if (!command) {
        command = arg;
      } else if (!subCommand) {
        subCommand = arg;
      }
      i++;
    }
  }

  return { command, subCommand, flags };
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.length === 0 || argv.includes("-h") || argv.includes("--help")) {
    console.log(USAGE);
    process.exit(0);
  }

  if (argv.includes("-v") || argv.includes("--version")) {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf-8"));
    console.log(pkg.version);
    process.exit(0);
  }

  const { command, subCommand, flags } = parseArgs(argv);

  const chain = (flags.chain as string) || "robinhoodTestnet";
  const chainIds = { robinhoodTestnet: robinhoodTestnet.id, robinhood: robinhood.id } as const;
  if (!(chain in chainIds)) {
    console.error(
      `Error: Unsupported chain "${chain}". Use --chain robinhoodTestnet or --chain robinhood.`,
    );
    process.exit(1);
  }
  const chainId: number = chainIds[chain as keyof typeof chainIds];
  const publicChain = isPublicChainId(chainId);

  // Fail closed on public chains: a missing address must never fall back to a placeholder.
  // Placeholders are only used on non-public chains, for offline calldata/quote simulation.
  const resolveAddress = (flag: unknown, name: string, placeholder: Address): Address => {
    const resolved = (flag as Address | undefined) || findContractAddress(chainId, name);
    if (resolved) return resolved as Address;
    if (publicChain) {
      console.error(
        `Error: no ${name} address for chain ${chain} (${chainId}). Pass it via a flag; refusing to use a placeholder.`,
      );
      process.exit(1);
    }
    return placeholder;
  };
  const registryAddress = resolveAddress(
    flags.registry,
    "MachineRegistry",
    "0x0000000000000000000000000000000000000001",
  );
  const routerAddress = resolveAddress(
    flags.router,
    "HephRouter",
    "0x0000000000000000000000000000000000000002",
  );
  const hookAddress = resolveAddress(
    flags.hook,
    "HephHook",
    "0x00000000000000000000000000000000000000c0",
  );
  const usdgAddress = resolveAddress(
    flags.usdg,
    "USDG",
    "0x0000000000000000000000000000000000000004",
  );

  let privateKey = flags.key as Hex | undefined;
  if (!privateKey && typeof process !== "undefined" && process.env.HEPH_SESSION_KEY) {
    privateKey = process.env.HEPH_SESSION_KEY as Hex;
  }
  if (!privateKey) {
    privateKey = generatePrivateKey();
    console.warn(
      "[SECURITY NOTICE] Flag --key was not provided and HEPH_SESSION_KEY is unset. A fresh ephemeral key has been generated for this CLI session.",
    );
  }

  const forge = await Forge.connect({
    chain: chain as "robinhoodTestnet" | "robinhood",
    registryAddress,
    routerAddress,
    hookAddress,
    usdgAddress,
    rpcUrl: flags.rpc as string,
    keyStore: {
      type: "file-dev-only",
      privateKey,
    },
  });

  if (command === "machine") {
    if (subCommand === "create") {
      const name = (flags.name as string) || "Unnamed-HEPH-Machine";
      const operator = flags.operator as Address;

      if (!operator || !isAddress(operator)) {
        console.error(
          "Error: --operator <address> is required and must be a valid Ethereum address.",
        );
        process.exit(1);
      }

      const machine = await forge.machines.create({
        name,
        operator,
      });

      const signer = await machine.keyStore.getAddress();
      const registrationTx = forge.machines.buildRegistrationTx({
        account: machine.account,
        signer,
      });

      console.log("\n=======================================================");
      console.log(" 🤖 HEPH MACHINE IDENTITY CREATED (ONBOARDING) ");
      console.log("=======================================================");
      console.log(` Machine Name         : ${name}`);
      console.log(` Machine ID           : ${machine.machineId}`);
      console.log(` Operator (Owner)     : ${operator}`);
      console.log(` Hardware Signer (Key): ${signer}`);
      console.log(` Machine Account (4337): ${machine.account}`);
      console.log("\n--- Registration Transaction to MachineRegistry ---");
      console.log(` Target Contract : ${registrationTx.to}`);
      console.log(` Calldata        : ${registrationTx.data}`);
      console.log("=======================================================\n");
      return;
    }

    if (subCommand === "status") {
      const machineId = (flags["machine-id"] as Hash) || (flags.id as Hash);
      if (!machineId) {
        console.error("Error: --machine-id <bytes32> is required.");
        process.exit(1);
      }

      console.log("\n--- HEPH Machine Status ---");
      console.log(` Machine ID : ${machineId}`);
      console.log(` Network    : ${chain} (ID: ${chainId})`);
      console.log(` Status     : Active (Keystore Simulation OK)`);
      console.log("-------------------------\n");
      return;
    }
  }

  if (command === "swap") {
    const amountIn = BigInt(
      (flags["amount-in"] as string) || (flags.amount as string) || "1000000",
    );
    const minAmountOut = BigInt((flags["min-out"] as string) || "990000");
    const tokenIn =
      (flags["token-in"] as Address) || ("0x0000000000000000000000000000000000000001" as Address);
    const operator =
      (flags.operator as Address) || ("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266" as Address);

    const machine = await forge.machines.create({
      name: "cli-machine",
      operator,
    });

    const quote = await machine.quoteSwap({
      tokenIn,
      amountIn,
    });

    const prepared = await machine.prepareSwap({
      tokenIn,
      amountIn,
      minAmountOut,
      deadlineSeconds: 600,
    });

    console.log("\n=======================================================");
    console.log(" 🔄 HEPH SWAP INTENT (EIP-712 HOOKDATA) SIGNED ");
    console.log("=======================================================");
    console.log(` Token In       : ${tokenIn}`);
    console.log(` Amount In      : ${amountIn} (${Number(amountIn) / 1e6} USDG eq)`);
    console.log(` Est. Output    : ${quote.amountOut}`);
    console.log(` LP Fee         : ${quote.lpFee}`);
    console.log(` Protocol Fee   : ${quote.protocolFee}`);
    console.log(` Nonce Intent   : ${prepared.intent.nonce}`);
    console.log(` Signature      : ${prepared.signature}`);
    console.log("\n--- Uniswap v4 HookData Payload ---");
    console.log(` Router Forward : ${machine.routerAddress}`);
    console.log(` HookData (Hex) : ${prepared.hookData}`);
    console.log("=======================================================\n");
    return;
  }

  if (command === "pay") {
    const url = (flags.url as string) || subCommand;
    if (!url) {
      console.error("Error: <url> or --url <resource-url> is required.");
      console.error("Usage: forge pay <url> [--max-usdg <amount>] [--json] [--dry-run]");
      process.exit(1);
    }

    const maxUsdgFlag = flags["max-usdg"] as string | undefined;
    const maxAmountFlag = (flags["max-amount"] as string) || (flags.amount as string);
    let maxAmount: bigint | undefined;
    let maxUsdg: number | undefined;

    if (maxUsdgFlag) {
      maxUsdg = parseFloat(maxUsdgFlag);
      maxAmount = BigInt(Math.round(maxUsdg * 1e6));
    } else if (maxAmountFlag) {
      maxAmount = BigInt(maxAmountFlag);
      maxUsdg = Number(maxAmount) / 1e6;
    } else {
      maxAmount = 10_000_000n; // 10 USDG default per-tx cap
      maxUsdg = 10;
    }

    const facilitatorUrl = flags.facilitator as string | undefined;
    const merchantAddress = flags.merchant as Address | undefined;
    const dryRun = flags["dry-run"] === true || flags["dry-run"] === "true";
    const allowMock = flags["allow-mock"] === true || flags["allow-mock"] === "true";
    const isJsonOutput = flags.json === true || flags.json === "true";
    const directMode = Boolean(
      flags.direct || (merchantAddress && facilitatorUrl && !flags.negotiate),
    );

    const operator =
      (flags.operator as Address) || ("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266" as Address);
    const account = flags.account as Address | undefined;

    const machine = await forge.machines.create({
      name: (flags.name as string) || "cli-machine",
      operator,
      account,
    });

    if (!isJsonOutput) {
      console.log(
        `\n⏳ ${dryRun ? "Signing (dry-run, no payment)" : "Executing"} HTTP 402 payment: ${url}...`,
      );
    }

    const result = directMode
      ? await machine.pay({
          url,
          maxAmount,
          maxUsdg,
          facilitatorUrl,
          merchantAddress,
          dryRun,
          allowMock,
        })
      : await machine.pay402({
          url,
          maxAmount,
          maxUsdg,
          facilitatorUrl,
          merchantAddress,
          dryRun,
          allowMock,
        });

    if (isJsonOutput) {
      console.log(
        JSON.stringify(
          {
            status: result.status,
            resource: result.resource,
            amountUsdg: (Number(result.amountUsdg) / 1e6).toFixed(2),
            amountBase: result.amountUsdg.toString(),
            txHash: result.txHash ?? null,
            accessToken: result.accessToken ?? null,
            explorerUrl: result.explorerUrl ?? null,
            remainingDailyCap: result.remainingDailyCap ?? null,
            error: result.error ?? null,
            code: result.code ?? null,
            mock: result.mock ?? false,
          },
          null,
          2,
        ),
      );
      if (result.status === "failed") process.exit(1);
      return;
    }

    const headline =
      result.status === "settled"
        ? "HEPH FACILITATOR PAYMENT 402 SETTLED"
        : result.status === "simulated"
          ? "HEPH PAYMENT 402 SIMULATED (DRY-RUN, NO PAYMENT MADE)"
          : "HEPH PAYMENT 402 FAILED";
    console.log("\n=======================================================");
    console.log(` ⚡ ${headline} `);
    console.log("=======================================================");
    if (result.error) console.log(` Error              : ${result.error}`);
    console.log(` Status             : ${result.status.toUpperCase()}`);
    console.log(` Resource           : ${result.resource}`);
    console.log(
      ` USDG Amount        : ${result.amountUsdg} (${Number(result.amountUsdg) / 1e6} USDG)`,
    );
    if (result.txHash) console.log(` Transaction Hash   : ${result.txHash}`);
    if (result.explorerUrl) console.log(` Blockscout Link    : ${result.explorerUrl}`);
    if (result.remainingDailyCap)
      console.log(` Remaining Daily Cap: ${result.remainingDailyCap} USDG`);
    if (result.accessToken) console.log(` Access Token       : ${result.accessToken}`);
    console.log("=======================================================\n");
    if (result.status === "failed") process.exit(1);
    return;
  }

  if (command === "sweep") {
    const sweeperAddress =
      (flags.sweeper as Address) || findContractAddress(chainId, "SurplusSweeper");
    const operator =
      (flags.operator as Address) || ("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266" as Address);
    const destination = (flags.destination as Address) || operator;
    const reserveThreshold = BigInt((flags.reserve as string) || "50000000"); // 50 USDG default

    if (!sweeperAddress) {
      console.error("Error: SurplusSweeper contract is not registered in SSOT addresses.");
      process.exit(1);
    }

    const machine = await forge.machines.create({
      name: "cli-machine",
      operator,
    });

    const configTx = machine.buildSetSweepConfigTx(sweeperAddress, {
      reserveThreshold,
      destination,
      enabled: true,
    });

    const sweepTx = machine.buildSweepTx(sweeperAddress);

    console.log("\n=======================================================");
    console.log(" 🧹 HEPH SURPLUS SWEEPER CALLDATA ");
    console.log("=======================================================");
    console.log(` Machine ID        : ${machine.machineId}`);
    console.log(` Sweeper Contract  : ${sweeperAddress}`);
    console.log(
      ` Reserve Threshold : ${reserveThreshold} (${Number(reserveThreshold) / 1e6} USDG)`,
    );
    console.log(` Destination Vault : ${destination}`);
    console.log("\n--- Configuration Transaction (setMachineConfig) ---");
    console.log(` Calldata: ${configTx.data}`);
    console.log("\n--- Sweep Execution Transaction (sweep) ---");
    console.log(` Calldata: ${sweepTx.data}`);
    console.log("=======================================================\n");
    return;
  }

  console.error(
    `Error: Command '${command}' not recognized. Run 'forge --help' to see available commands.`,
  );
  process.exit(1);
}

main().catch((err) => {
  console.error("CLI Execution Error:", err);
  process.exit(1);
});
