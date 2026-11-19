# @heph/forge-sdk

Official TypeScript SDK for the HEPH protocol (*Hook for Embodied Physical Hardware*).

This SDK lets physical devices (robots, drones, charging stations, DePIN devices):
1. Generate a secure session key (in a TPM or secure element).
2. Register their on-chain identity in `MachineRegistry`.
3. Sign EIP-712 swaps under Talos Policy spending limits.
4. Pay for services autonomously through the HTTP 402 Facilitator protocol.

## Installation
```bash
bun add @heph/forge-sdk
```

## Usage Example
```ts
import { Forge } from "@heph/forge-sdk";

// 1. Initialize the Forge Client
const forge = await Forge.connect({
  chain: "robinhoodTestnet",
  keyStore: { type: "file-dev-only", privateKey: "0x..." },
  registryAddress: "0x...",
  routerAddress: "0x...",
});

// 2. Onboard a New Machine
const machine = await forge.machines.create({
  name: "delivery-bot-01",
  operator: "0xOperatorAddress...",
});

// Security note (SEC-FIX-01): when `factoryAddress` + `rpcUrl` are configured, the account address
// is predicted with a RANDOM 256-bit salt. Keep `machine.salt` so the address can be recomputed.
// Do not publish the account address before it is registered. Before funding the account (paymaster
// credit deposit, USDG transfer), make sure no other operator has already claimed it:
//   await forge.machines.verifyRegistration({ account: machine.account, operator });
// (throws `AccountClaimedError` if the account is registered by another operator).

// 3. Swap Revenue to USDG
const swapResult = await machine.swap({
  tokenIn: "0xRewardToken...",
  amountIn: 10_000_000n,
  minAmountOut: 9_500_000n,
});

// 4. Pay Operating Costs (HTTP 402)
const payment = await machine.pay({
  url: "https://charger.example/start",
  maxAmount: 100_000n, // $0.10 USDG
});
```
