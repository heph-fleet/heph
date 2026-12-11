import { createPublicClient, http, formatEther, formatUnits } from "viem";

const MAINNET_RPC = "https://rpc.mainnet.chain.robinhood.com";
const TESTNET_RPC = "https://rpc.testnet.chain.robinhood.com";

const MAINNET_USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";
const TESTNET_USDG = "0x4b40a882fbdbac52e30865e5d730a996bf5805a2";

const ERC20_ABI = [
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function",
    name: "decimals",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "uint8" }],
  },
] as const;

const TARGETS = [
  {
    name: "Operator Wallet",
    address: "0x911Bf0fd05A53eC2d06952Ee2Fca8b17CBeA3Bad" as const,
    type: "Operator EOA",
  },
  {
    name: "HEPH-REF-001 Account",
    address: "0x5f1d9B02222b3aa48Ec81aEb32bF4109EE7f4175" as const,
    type: "Machine Smart Account (ERC-4337)",
  },
  {
    name: "HEPH-REF-001 Session Key",
    address: "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC" as const,
    type: "Machine Hardware Session Key (EOA)",
  },
  {
    name: "HEPH-REF-002 Account",
    address: "0x8E358e4b9135B99e501bA38391076293E7f2457D" as const,
    type: "Machine Smart Account (ERC-4337)",
  },
  {
    name: "HEPH-REF-002 Session Key",
    address: "0x90F79bf6EB2c4f870365E785982E1f101E93b906" as const,
    type: "Machine Hardware Session Key (EOA)",
  },
  {
    name: "HEPH-REF-003 Account",
    address: "0xCbD0eDdE71Ef8Ba2D04C34d212aF863b8a02616d" as const,
    type: "Machine Smart Account (ERC-4337)",
  },
  {
    name: "HEPH-REF-003 Session Key",
    address: "0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65" as const,
    type: "Machine Hardware Session Key (EOA)",
  },
];

async function checkChain(name: string, rpcUrl: string, usdgAddress: string, chainId: number) {
  console.log(`================================================================================`);
  console.log(`Checking Chain: ${name} (Chain ID: ${chainId})`);
  console.log(`RPC URL: ${rpcUrl}`);
  console.log(`USDG Contract: ${usdgAddress}`);
  console.log(`================================================================================\n`);

  const client = createPublicClient({
    transport: http(rpcUrl, { timeout: 10_000 }),
  });

  let usdgDecimals = 6;
  try {
    usdgDecimals = await client.readContract({
      address: usdgAddress as `0x${string}`,
      abi: ERC20_ABI,
      functionName: "decimals",
    });
  } catch (e) {
    console.log(`[Notice] Could not fetch USDG decimals, defaulting to 6: ${(e as Error).message}`);
  }

  for (const target of TARGETS) {
    let ethBal = "0";
    let usdgBal = "0";
    let ethError = "";
    let usdgError = "";

    try {
      const rawEth = await client.getBalance({ address: target.address });
      ethBal = formatEther(rawEth);
    } catch (e) {
      ethError = (e as Error).message;
    }

    try {
      const rawUsdg = await client.readContract({
        address: usdgAddress as `0x${string}`,
        abi: ERC20_ABI,
        functionName: "balanceOf",
        args: [target.address],
      });
      usdgBal = formatUnits(rawUsdg, usdgDecimals);
    } catch (e) {
      usdgError = (e as Error).message;
    }

    console.log(`• ${target.name} (${target.type})`);
    console.log(`  Address: ${target.address}`);
    console.log(`  ETH Gas: ${ethBal} ETH ${ethError ? `[Error: ${ethError}]` : ""}`);
    console.log(`  USDG:    ${usdgBal} USDG ${usdgError ? `[Error: ${usdgError}]` : ""}`);
    console.log(``);
  }
}

async function main() {
  try {
    await checkChain("Robinhood Chain Mainnet", MAINNET_RPC, MAINNET_USDG, 4663);
  } catch (err) {
    console.error("Mainnet check failed:", (err as Error).message);
  }

  try {
    await checkChain("Robinhood Chain Testnet", TESTNET_RPC, TESTNET_USDG, 46630);
  } catch (err) {
    console.error("Testnet check failed:", (err as Error).message);
  }
}

main().catch(console.error);
