# @heph/forge-sdk

Official TypeScript SDK for the HEPH protocol (*Hook for Embodied Physical Hardware*).

This SDK lets physical devices (robots, drones, charging stations, DePIN devices):
1. Generate a secure session key (in a TPM or secure element).
2. Register their on-chain identity in `MachineRegistry`.
3. Sign EIP-712 swaps under Talos Policy spending limits.
4. Pay for services autonomously through the HTTP 402 Facilitator protocol.

> **Status: beta (`0.1.0-beta`), testnet only.** The contracts have not had an external audit
> and the bundled addresses cover Robinhood Chain Mainnet (4663), Testnet (46630) and local Anvil
> (31337); `HephHook` and `HephRouter` are not deployed on mainnet yet.
> Do not use it with real funds.

## Installation
```bash
npm install @heph/forge-sdk@next    # or: bun add @heph/forge-sdk@next
```
Requires Node.js >= 22. The package is ESM-only. The `heph-forge` / `forge-cli` binaries are included.

## Key storage and security
- `file-dev-only` keeps a raw private key in memory. It is for development and tests, and it is
  rejected when `NODE_ENV=production`.
- `tpm` / `secure-element` is **not yet backed by real hardware**: the key is derived from a
  software seed and the PCR quote is simulated. In production the simulation is rejected and a
  hardware device is required, but the SDK does not yet prove the key lives inside the hardware.
  Do not rely on it as a non-exportable key store until real TPM2 / PKCS#11 integration lands.
- Never commit private keys. Use an external signer or the Foundry keystore for operator keys.

## CLI
```bash
npx heph-forge --help
npx heph-forge --version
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

// When `factoryAddress` + `rpcUrl` are configured, the account address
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
