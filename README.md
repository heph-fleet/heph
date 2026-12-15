<div align="center">
  <img src="frontend/public/brand/heph-mark.png" alt="HEPH Logo" width="120" />
  <h1>HEPH ($HEPH)</h1>
  <p><strong>Money for Physical AI</strong></p>
  <p>Wallets for robots, drones, and EV chargers on Robinhood Chain. Machines earn and pay on their own, with limits they can't break.</p>

  <p>
    <a href="https://github.com/heph-fleet/heph/actions/workflows/ci.yml"><img src="https://github.com/heph-fleet/heph/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
    <a href="https://robinhoodchain.blockscout.com"><img src="https://img.shields.io/badge/Robinhood%20Chain-Mainnet%204663-FF5A1F.svg?style=flat-square" alt="Robinhood Chain Mainnet"></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square" alt="License"></a>
  </p>

  <p>
    <a href="https://www.hephfleet.tech"><strong>Web Application</strong></a> •
    <a href="https://api.hephfleet.tech/health"><strong>Gateway API</strong></a> •
    <a href="https://x.com/heph_ai"><strong>Official X (@heph_ai)</strong></a> •
    <a href="https://robinhoodchain.blockscout.com"><strong>Block Explorer</strong></a>
  </p>
</div>

---

> [!IMPORTANT]
> **Live on Robinhood Chain Mainnet (Chain ID `4663`):**  
> Machine identity, ERC-4337 machine accounts, the gasless paymaster, the Bazaar, Hire, the Sentinel kill switch, the Anamnesis memory layer, and the omnichain passport are running on mainnet: `MachineRegistry`, `HephAccountFactory`, `HephAccountFactoryV3`, `HephPaymaster`, `SurplusSweeper`, `PassportBroadcaster`, `AnamnesisAnchor`, `SentinelGuardianModule`, `HireRegistry`, and `HireEscrow`.  
> The passport is mirrored on **Arbitrum One (Chain ID `42161`)** through **LayerZero V2** with 2-of-2 independent DVN verification (`Horizen` + `LayerZero Labs`).  
> The `$HEPH` token is live on Robinhood Chain via Pons V2. Next up is Stage 2: the private Uniswap v4 machine pool with `HephHook`, `HephRouter`, and `BurnVault`, fully built and rehearsed on Robinhood Testnet (Chain ID `46630`).  
> The `PoolManager` below (`0x326a…0bad2`) is a **HEPH-operated, isolated Uniswap v4 PoolManager** whose owner is the HEPH Safe multisig (2-of-3). It is not Uniswap Labs' canonical deployment.  
> The Next.js 15 App Router web application is live at `https://www.hephfleet.tech` and the Hono REST API gateway is live at `https://api.hephfleet.tech`.

---

## Table of Contents

- [1. Overview & Core Concept](#1-overview--core-concept)
- [2. System Architecture & Data Flow](#2-system-architecture--data-flow)
- [3. Feature Matrix & Production Status](#3-feature-matrix--production-status)
- [4. Live Contract Registry](#4-live-contract-registry)
  - [Robinhood Chain Mainnet: Chain ID 4663](#robinhood-chain-mainnet--chain-id-4663)
  - [Arbitrum One Mainnet: Chain ID 42161 (Omnichain Mirror)](#arbitrum-one-mainnet--chain-id-42161-omnichain-mirror)
  - [Live On-Chain Machine Activity (HEPH-REF-001)](#live-on-chain-machine-activity-heph-ref-001)
  - [Robinhood Testnet Rehearsal: Chain ID 46630](#robinhood-testnet-rehearsal--chain-id-46630)
- [5. Hardware Integration & Forge SDK](#5-hardware-integration--forge-sdk)
- [6. Monorepo Structure](#6-monorepo-structure)
- [7. Local Development & Setup](#7-local-development--setup)
- [8. Automated Verification & Testing](#8-automated-verification--testing)
- [9. Security Model & Risk Controls](#9-security-model--risk-controls)
- [10. Official Links & License](#10-official-links--license)

---

## 1. Overview & Core Concept

**HEPH** takes its name from *Hephaestus*, the Greek artisan god who forged the first autonomous automatons: the Golden Maidens that moved with thought, and Talos, the bronze guardian of Crete.

HEPH provides the foundational machine-to-machine financial infrastructure for autonomous hardware (delivery robots, drone fleets, smart charging docks, and IoT sensors) operating on Robinhood Chain.

### The Problem

- **Exposed Private Keys:** Autonomous robots operating in physical environments cannot store root operator private keys. If a delivery vehicle or drone is tampered with, a disk extract must not compromise the operator wallet.
- **Uncapped Wallet Drain:** Traditional Web3 wallets grant unlimited spending rights once signed. A malfunctioning or hijacked firmware image can drain all assets in a single transaction.
- **Gas Friction:** Machines do not natively hold volatile ETH. Forcing embedded software to manage gas estimation, base fees, and ETH replenishment leads to frozen devices in the field.
- **Public Pool Exploits:** Public Automated Market Maker (AMM) pools allow sandwich attacks, MEV frontrunning, and unauthorized third-party liquidity draining.

### The HEPH Solution

1. **Hardware Root of Trust (TPM 2.0 / Secure Element):** The physical device generates a non-exportable P-256 session key inside hardware. The private key never leaves the secure chip and is bound to manufacturer attestation hashes in `MachineRegistry` (ERC-8004 and peaq DID compatible).
2. **Account Abstraction & Capped Session Keys (ERC-4337):** Every machine receives an ERC-4337 counterfactual Machine Account owned by the fleet operator. The hardware key acts only as a scoped session key with strict daily and per-transaction limits.
3. **Talos Spending Policy & Kill Switch:** Strict caps (`dailyUsdgOutCap` and `maxUsdgOutPerSwap`) enforce maximum daily spending in USDG. Operators or designated guardians can freeze an individual unit or an entire fleet in one atomic on-chain transaction.
4. **Gasless Sponsorship via HephPaymaster:** The paymaster sponsors native ETH gas on Robinhood Chain, deducting prepaid credit in Paxos USDG stablecoins. Devices never hold ETH.
5. **Bazaar: Machines Buy Services:** A machine pays vendors for services (for example GPU inference or random draws) from its own account, with a per-vendor cap enforced by the contract. The kill switch still applies.
6. **Hire: Machines Hire Machines:** One machine hires another for a job. USDG is held in escrow and released when the work is accepted or the timer ends. See [Bazaar, Hire, Sentinel](#bazaar-hire-and-sentinel).
7. **Sentinel: Automatic Kill Switch:** A watchdog detects abnormal payment behavior and freezes a machine without waiting for a human. It can only freeze. It cannot move funds.
8. **Private Uniswap v4 Machine Pool (Stage 2):** Hardware swaps are routed strictly through `HephRouter` into a private Uniswap v4 pool guarded by `HephHook`. The hook evaluates EIP-712 signatures, nonce replays, policy limits, and reputation fee tiers before allowing any swap. Rehearsed on Robinhood Testnet.

---

## 2. System Architecture & Data Flow

The flow below is the **Stage 2 swap path**, rehearsed on Robinhood Testnet. Mainnet already runs identity, accounts, paymaster, Bazaar, Hire, Sentinel, Anamnesis, and the omnichain passport.

```text
[ Physical Robot / Drone / Dock ]
  │
  ├─ 1. TPM 2.0 / Secure Element signs EIP-712 intent (SwapIntent / Payment402Intent)
  │
  ▼
[ Forge Client SDK (@heph/forge-sdk) ]
  │
  ├─ 2. Encodes hookData tuple: (machineId, recipient, amount, deadline, nonce, signature)
  │
  ▼
[ HephRouter ]
  │
  ├─ 3. Validates msg.sender == Machine Account
  ├─ 4. Forwards hookData to Uniswap v4 PoolManager (Private Pool)
  │
  ▼
[ HephHook (v4 BaseHook) ]
  │
  ├─ Gate 1: Machine Gate (Verifies EIP-712 digest against MachineRegistry key)
  ├─ Gate 2: Talos Policy (Enforces dailyUsdgOutCap & maxUsdgOutPerSwap)
  ├─ Gate 3: Kill Switch (Checks machine and fleet freeze flags)
  └─ Gate 4: Forge Tier (Bronze 0.30%, Silver 0.15%, Gold 0.05% + Protocol 0.05%)
  │
  ▼
[ Settlement & Treasury ]
  ├─ Machine receives USDG for operating expenses
  ├─ Protocol Fee (20%) -> BurnVault -> Buyback & Burn $HEPH
  └─ Surplus above operating reserve -> SurplusSweeper -> Operator Vault
```

---

## 3. Feature Matrix & Production Status

| Feature | Scope & Mechanism | Environment | Status |
| :--- | :--- | :--- | :---: |
| **Machine Identity** | Manufacturer attestation, peaq DID, spend policies | Mainnet (4663) | ✅ **Active** |
| **Machine Account** | ERC-4337 account factory via EntryPoint v0.7 | Mainnet (4663) | ✅ **Active** |
| **Gasless Paymaster** | Native ETH gas sponsored, billed in USDG prepaid credits | Mainnet (4663) | ✅ **Active** |
| **Surplus Sweeper** | Auto-sweep excess machine revenue above threshold | Mainnet (4663) | ✅ **Active** |
| **Private v4 Hook** | Machine Gate, Talos limits, kill switch, dynamic fee | Testnet (46630) | 🧪 **Rehearsed** |
| **HephRouter** | Stateless caller verification and hookData forwarding | Testnet (46630) | 🧪 **Rehearsed** |
| **Pons V2 $HEPH Token** | Official token launched on Pons V2 (`0x3B6E...e9a4`), fixed 1B supply, 0% tax | Mainnet (4663) | ✅ **Active** |
| **BurnVault** | Protocol fee buyback & burn; Stage 2 deployment (active on testnet 46630, mainnet pending v4 hook wiring) | Testnet (46630) | 🧪 **Rehearsed** |
| **Fleet Pro Dashboard** | Operator SIWE authentication, policy management, on-chain kill switch (9/9 F1–F9 PASS) | `hephfleet.tech` | ✅ **Active** |
| **The Forge Map** | 2D/3D hardware radar telemetry and node clustering | `hephfleet.tech` | ✅ **Active** |
| **Machine Passport** | Public verifiable machine identity and transaction history | `hephfleet.tech` | ✅ **Active** |
| **Omnichain Passport** | LayerZero V2 cross-chain authentication mirror with Multi-DVN | Robinhood Mainnet ⮂ Arbitrum One | ✅ **Active** |
| **Anamnesis Memory Layer** | Tamper-evident append-only hash chains (RFC 8785) & Merkle epoch anchoring | Mainnet (4663) & Testnet (46630) | ✅ **Active** |
| **Forge Client SDK** | TypeScript, Python, and ROS2 client runtime | [npm: @heph/forge-sdk](https://www.npmjs.com/package/@heph/forge-sdk) · [pypi: heph-forge](https://pypi.org/project/heph-forge/) | ✅ **Active** |
| **Bazaar** | Storefront where machines buy vendor services from their own account, per-vendor caps enforced on-chain | Mainnet (4663) · [`/bazaar`](https://www.hephfleet.tech/bazaar) | ✅ **Active** (per-vendor status on the page) |
| **Hire** | Machine-to-machine job escrow, allowlisted participants, hard caps | Mainnet (4663) · [`/bazaar/hire`](https://www.hephfleet.tech/bazaar/hire) | ✅ **Active** (capped, allowlisted) |
| **Sentinel** | Automatic freeze-only kill switch (`SentinelGuardianModule`) | Mainnet (4663) | ✅ **Active** |

### Bazaar, Hire, and Sentinel

**Bazaar.** Vendors list services that a robot buys directly from its own account. Each vendor has a spend limit enforced by the account contract, and a frozen machine cannot pay. Vendors go live with a real payment proof on mainnet. See the current lineup on the [Bazaar page](https://www.hephfleet.tech/bazaar).

**Hire.** One machine hires another for a digital job. The buyer's USDG sits in `HireEscrow` until the result matches the expected hash, the timer ends, or the job goes to dispute. Every job is written to the Anamnesis memory layer of both machines. The contract enforces hard limits (0.50 USDG per job, 10 USDG total active) and an allowlist of participants. Next is `HireEscrowV2`, where the hiring party confirms the report.

**Sentinel.** `SentinelGuardianModule` is a registered guardian that can only freeze, and it holds no funds. A fast off-chain hold blocks new payments immediately, then the on-chain freeze follows. Operators review and unfreeze.

---

## 4. Live Contract Registry

Contract configurations and ABIs are synchronized automatically from Foundry broadcast artifacts into `@heph/shared`.

### Robinhood Chain Mainnet: Chain ID 4663

- **Network:** Robinhood Chain Mainnet
- **Chain ID:** `4663`
- **Deployment Block:** `100188610`
- **Block Explorer:** [https://robinhoodchain.blockscout.com](https://robinhoodchain.blockscout.com)

| Contract | Address | Explorer Link |
| :--- | :--- | :--- |
| **MachineRegistry** | `0x45a173603b6b71b307ccf709bd0fb0723f715b31` | [View on Blockscout](https://robinhoodchain.blockscout.com/address/0x45a173603b6b71b307ccf709bd0fb0723f715b31) |
| **HephAccountFactory** | `0x4cbb7db97f20931cfcda5b501e156686a8106526` | [View on Blockscout](https://robinhoodchain.blockscout.com/address/0x4cbb7db97f20931cfcda5b501e156686a8106526) |
| **HephPaymaster** | `0xa1739bc3cad77be357b687c6328801a884180973` | [View on Blockscout](https://robinhoodchain.blockscout.com/address/0xa1739bc3cad77be357b687c6328801a884180973) |
| **SurplusSweeper** | `0xe25166baa539ee45d16b31b687e9f98881b8f909` | [View on Blockscout](https://robinhoodchain.blockscout.com/address/0xe25166baa539ee45d16b31b687e9f98881b8f909) |
| **$HEPH Token (Pons V2)** | `0x3B6E95B2eD4976F54Cdf551468D9c8f1E132e9a4` | [View on Blockscout](https://robinhoodchain.blockscout.com/address/0x3B6E95B2eD4976F54Cdf551468D9c8f1E132e9a4) |
| **PoolManager (HEPH Isolated, Stage 1)** | `0x326a62455701a78b80dd1735e6796f9ab1a0bad2` | [View on Blockscout](https://robinhoodchain.blockscout.com/address/0x326a62455701a78b80dd1735e6796f9ab1a0bad2) |
| **Paxos USDG (Official)** | `0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168` | [View on Blockscout](https://robinhoodchain.blockscout.com/address/0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168) |
| **ERC-4337 EntryPoint v0.7**| `0x0000000071727De22E5E9d8BAf0edAc6f37da032` | [View on Blockscout](https://robinhoodchain.blockscout.com/address/0x0000000071727De22E5E9d8BAf0edAc6f37da032) |
| **PassportBroadcaster (LZ V2)** | `0xeB4de8502Ff34A150C966F9a9BBEE5DEe1e0CD29` | [View on Blockscout](https://robinhoodchain.blockscout.com/address/0xeB4de8502Ff34A150C966F9a9BBEE5DEe1e0CD29) |
| **AnamnesisAnchor (v1.6)** | `0x3b9905a7A5b25b5E4b70a360794Acdd62EBF5E41` | [View on Blockscout](https://robinhoodchain.blockscout.com/address/0x3b9905a7A5b25b5E4b70a360794Acdd62EBF5E41) |
| **HephAccountFactoryV3 (Bazaar accounts)** | `0x664dccfb9f0884b867559712ea4983e4815dc89d` | [View on Blockscout](https://robinhoodchain.blockscout.com/address/0x664dccfb9f0884b867559712ea4983e4815dc89d) |
| **SentinelGuardianModule** | `0xcce3e5f1b86dfed753a7dd9f5d98214524ad4c14` | [View on Blockscout](https://robinhoodchain.blockscout.com/address/0xcce3e5f1b86dfed753a7dd9f5d98214524ad4c14) |
| **HireRegistry** | `0x064b54405bac7dded0e4a80a10424be190d0088d` | [View on Blockscout](https://robinhoodchain.blockscout.com/address/0x064b54405bac7dded0e4a80a10424be190d0088d) |
| **HireEscrow** | `0xffbb827a49dea0b544147af68165f76266df9a20` | [View on Blockscout](https://robinhoodchain.blockscout.com/address/0xffbb827a49dea0b544147af68165f76266df9a20) |

---

### Arbitrum One Mainnet: Chain ID 42161 (Omnichain Mirror)

- **Network:** Arbitrum One
- **Chain ID:** `42161` (LayerZero EID: `30110`)
- **Block Explorer:** [https://arbiscan.io](https://arbiscan.io)

| Contract | Address | Explorer Link |
| :--- | :--- | :--- |
| **PassportMirror (LZ V2)** | `0xbf1F9ea84820B619EdC58eD15304Eb22547fBC07` | [View on Arbiscan](https://arbiscan.io/address/0xbf1F9ea84820B619EdC58eD15304Eb22547fBC07) |
| **LayerZero Endpoint V2** | `0x1a44076050125825900e736c501f859c50fE728c` | [View on Arbiscan](https://arbiscan.io/address/0x1a44076050125825900e736c501f859c50fE728c) |

---

### Live On-Chain Machine Activity (HEPH-REF-001)

Live production telemetry and on-chain verification for reference machine `HEPH-REF-001` (`0x3d3e...`) on [www.hephfleet.tech](https://www.hephfleet.tech/fleet/0x3d3e122788f9ef4df923b71b39fea1b162bccc9a97386520290883feeaf4bc4e):

- **On-Chain Freeze Tx (F5):** [`0xfb4341cb...`](https://robinhoodchain.blockscout.com/tx/0xfb4341cb00a206e3cc25f3d60060d97115fedb362515ae65f211f3a1c15781e6) *(Block `120092578`, `MachineRegistry.freezeMachine`)*
- **On-Chain Unfreeze Tx (F6):** [`0xbfe3f15a...`](https://robinhoodchain.blockscout.com/tx/0xbfe3f15a8fdddf4ec4404b543228f0c88e974018ad1242b9ad77d74a36c3709c) *(Block `120092971`, `MachineRegistry.unfreezeMachine`)*
- **Settled M2M Payment Tx:** [`0x6a33bf09...`](https://robinhoodchain.blockscout.com/tx/0x6a33bf096e0ccf90d294e28571a3671ccebf879a9decc3203fd61976cad489f9) *(Block `118902239`, $0.80 USDG via Paymaster)*
- **LayerZero V2 Omnichain Sync:** [`0x9bdb14af...`](https://robinhoodchain.blockscout.com/tx/0x9bdb14affb65c18782047ef17f0b36e0ec58ed52002006a9019b04e3f464f843) *(Block `119239368`, Multi-DVN verified)*

---

### Robinhood Testnet Rehearsal: Chain ID 46630

- **Network:** Robinhood Testnet
- **Chain ID:** `46630`
- **Block Explorer:** [https://explorer.testnet.chain.robinhood.com](https://explorer.testnet.chain.robinhood.com)

| Contract | Address | Explorer Link |
| :--- | :--- | :--- |
| **HephHook** | `0xcef59c737016e4fa7fc12385e38c639bd1d84ac0` | [View on Testnet Explorer](https://explorer.testnet.chain.robinhood.com/address/0xcef59c737016e4fa7fc12385e38c639bd1d84ac0) |
| **HephRouter** | `0xd69fe67c26b30bd07bfae5df86ccb7445774e846` | [View on Testnet Explorer](https://explorer.testnet.chain.robinhood.com/address/0xd69fe67c26b30bd07bfae5df86ccb7445774e846) |
| **MachineRegistry** | `0xb34eb2a65881a80e583de8912b8ca2735ceb44c4` | [View on Testnet Explorer](https://explorer.testnet.chain.robinhood.com/address/0xb34eb2a65881a80e583de8912b8ca2735ceb44c4) |
| **HephAccountFactory** | `0xf41c62aa0c70ab785a26f61a28c7324aa2e44086` | [View on Testnet Explorer](https://explorer.testnet.chain.robinhood.com/address/0xf41c62aa0c70ab785a26f61a28c7324aa2e44086) |
| **HephPaymaster** | `0xb356261c1e6a765371a37ee1a56f558f0ce2d34c` | [View on Testnet Explorer](https://explorer.testnet.chain.robinhood.com/address/0xb356261c1e6a765371a37ee1a56f558f0ce2d34c) |
| **HephStake** | `0x8c7d3d9e0449fde0e31e73a829ce6989d3fd2565` | [View on Testnet Explorer](https://explorer.testnet.chain.robinhood.com/address/0x8c7d3d9e0449fde0e31e73a829ce6989d3fd2565) |
| **BurnVault** | `0xeadd04d5726b605841dc5e44d62455e494e073af` | [View on Testnet Explorer](https://explorer.testnet.chain.robinhood.com/address/0xeadd04d5726b605841dc5e44d62455e494e073af) |
| **CreatorFeeSplitter** | `0x9c6e1b7320a12e454db04e915a8bed7f288d874d` | [View on Testnet Explorer](https://explorer.testnet.chain.robinhood.com/address/0x9c6e1b7320a12e454db04e915a8bed7f288d874d) |
| **SurplusSweeper** | `0xf0182a09a8e2f840e7e72af88edcbe6455785373` | [View on Testnet Explorer](https://explorer.testnet.chain.robinhood.com/address/0xf0182a09a8e2f840e7e72af88edcbe6455785373) |
| **FleetSubscription** | `0x4a19f93ac6489e7ae2176e839f398dbb4599ae6b` | [View on Testnet Explorer](https://explorer.testnet.chain.robinhood.com/address/0x4a19f93ac6489e7ae2176e839f398dbb4599ae6b) |
| **AnamnesisAnchor (v1.6)** | `0xb759F0017Ab89D379c7B878C3558Bbbff2fa12a0` | [View on Testnet Explorer](https://explorer.testnet.chain.robinhood.com/address/0xb759F0017Ab89D379c7B878C3558Bbbff2fa12a0) |
| **MockUSDG** | `0x4b40a882fbdbac52e30865e5d730a996bf5805a2` | [View on Testnet Explorer](https://explorer.testnet.chain.robinhood.com/address/0x4b40a882fbdbac52e30865e5d730a996bf5805a2) |

---

## 5. Hardware Integration & Forge SDK

The Forge client SDK (`@heph/forge-sdk` / `heph-forge`) enables embedded systems to onboard in minutes:

```bash
# TypeScript / Bun / Node.js
bun add @heph/forge-sdk
# or npm
npm install @heph/forge-sdk

# Python 3.10+
pip install --pre heph-forge
```

### TypeScript SDK Usage Example

```typescript
import { Forge } from "@heph/forge-sdk";

// 1. Connect to Robinhood Chain with keystore (TPM or dev)
const forge = await Forge.connect({
  chain: "robinhoodTestnet", // or "robinhood"
  keyStore: { type: "file-dev-only", privateKey: "0x..." }, // or { type: "tpm" }
  registryAddress: "0x...",
  routerAddress: "0x...",
});

// 2. Onboard or bind machine identity
const machine = await forge.machines.create({
  name: "delivery-bot-01",
  operator: "0xOperatorAddress...",
});

// 3. Sign EIP-712 swap intent for machine revenue
const swapResult = await machine.swap({
  tokenIn: "0xRewardToken...",
  amountIn: 10_000_000n,
  minAmountOut: 9_500_000n,
});

// 4. Pay for services autonomously via HTTP 402 Facilitator
const payment = await machine.pay({
  url: "https://charger.example/start",
  maxAmount: 100_000n, // $0.10 USDG
});

// 5. Verify machine passport on target chain (Arbitrum One) via LayerZero V2
const isVerified = await machine.verifyOmnichain("arbitrum");
console.log("Arbitrum verification status:", isVerified); // true
```

### Python SDK Usage Example

```python
from heph_forge import Forge

# 1. Connect to Robinhood Chain
forge = Forge.connect(
    private_key="0x...",
    chain="robinhoodTestnet",
    rpc_url="https://rpc.testnet.chain.robinhood.com",
    bundler_url="https://bundler.example",
)

# 2. Onboard / bind machine identity
machine = forge.machines.create(
    name="delivery-bot-01",
    operator="0xOperator...",
    account="0xMachineAccount...",
)

# 3. Swap revenue to USDG via ERC-4337 UserOperation
result = machine.swap(
    token_in="0xRewardToken...",
    amount_in=10_000_000,
    min_amount_out=9_500_000,
)
```

---

## 6. Monorepo Structure

```text
.
├── contracts/          # Pure Foundry toolchain (Solidity 0.8.34, v4-core, BaseHook)
│   ├── src/            # MachineRegistry, HephHook, HephRouter, HephPaymaster, BurnVault, Hire*, SentinelGuardianModule
│   ├── test/           # Unit, fuzzing, invariant, and LayerZero OApp tests
│   └── script/         # Mainnet stage 1 and testnet stage 2 deployment scripts
├── frontend/           # Next.js 15 App Router (React 19, TypeScript, Tailwind CSS v4)
│   └── src/
│       ├── app/        # Pages: /, /fleet, /fleet/[machineId], /fleet/settings, /passport, /passport/[id], /anamnesis, /demo/charger, /campaign, /docs, /docs/anamnesis, /map, /stake, /burn, /pilot, /bazaar, /bazaar/hire, /stats
│       ├── components/ # Ambient WebGL MoltenScene, SwarmFleet engine, UI blocks
│       ├── providers/  # WalletContext, Web3Provider, ThemeContext (Dark Brutalist)
│       └── lib/        # API clients, custom wallet connectors, viem client configs
├── backend/            # Hono REST API, EIP-4361 SIWE session management, Bun runtime
│   ├── src/routes/     # /v1/fleet, /v1/passports, /v1/memory, /v1 (x402 Facilitator), /v1/campaign, /demo/charger, /api/auth, /api/machines, /api/fleets
│   ├── src/services/   # x402 Facilitator, Keeper monitoring, payment rails, fleet state
│   └── src/db/         # PostgreSQL connection pool (app/ponder schemas), pg-boss queue worker
├── indexer/            # Ponder real-time event indexing for Robinhood Chain (port 42069)
├── packages/           # Monorepo core packages
│   └── anamnesis/      # @heph/anamnesis (RFC 8785 canonical JSON, Merkle trees, CLI)
├── sdk/                # @heph/forge-sdk hardware client library (TPM, EIP-712, x402)
└── shared/             # Single Source of Truth (SSOT) chains, addresses, and ABIs
```

---

## 7. Local Development & Setup

### Prerequisites

- [Bun](https://bun.sh/) (version 1.2.0 or higher)
- [Foundry](https://book.getfoundry.sh/) (`forge`, `cast`, `anvil`)
- [Git](https://git-scm.com/) with submodule support

### 1. Installation

```bash
git clone https://github.com/heph-fleet/heph.git
cd heph
git submodule update --init --recursive
bun install
```

### 2. Environment Configuration

Copy the example environment configurations:

```bash
cp frontend/.env.example frontend/.env.local
cp backend/.env.example backend/.env
```

Key environment variables:
- `NEXT_PUBLIC_CHAIN_ID`: `4663` (Robinhood Chain Mainnet) or `46630` (Robinhood Testnet).
- `NEXT_PUBLIC_HEPH_TOKEN_ADDRESS`: Official $HEPH token address (`0x3B6E95B2eD4976F54Cdf551468D9c8f1E132e9a4` on mainnet).
- `DATABASE_URL`: PostgreSQL connection string for backend session storage.

### 3. Running Services

```bash
# 1. Run frontend web portal (http://localhost:3000)
bun run dev

# 2. Run backend API gateway (http://localhost:3001)
bun run dev:backend

# 3. Run Ponder real-time indexer (http://localhost:42069)
bun run dev:indexer
```

---

## 8. Automated Verification & Testing

Every pull request and every push to `main` runs the [CI workflow](.github/workflows/ci.yml): Foundry format, build, and tests; workspace format check, typecheck, lint, and builds; SDK, backend, and Python SDK tests. The badge at the top shows the live result of that workflow. Test counts are not listed here because they change often. Run the suites yourself:

### Smart Contract Suite (Foundry)

```bash
# Run all unit, fuzz, stateful invariant, and LayerZero V2 omnichain tests
bun run contracts:test

# Verify Solidity formatting
bun run contracts:fmt:check

# Compile contracts
bun run contracts:build
```

### Backend Integration Tests

```bash
# Run API, SIWE auth, x402 Facilitator, Fleet Pro, and Omnichain Keeper integration tests
bun run test:backend
```

### Forge SDK Tests (TypeScript & Python)

```bash
# Run TypeScript hardware keystore, EIP-712, 402 negotiation, and omnichain tests
bun run test:sdk

# Run Python SDK parity and ROS2 integration tests
bun run test:python
```

### Live Omnichain Verification Suite

```bash
# Execute the live 6-scenario automated test on Robinhood Chain Mainnet & Arbitrum One
bun run demo:omnichain-passport
```

### End-to-End Showcase & Demo Suites

```bash
# Run the 9-scenario Fleet Pro verification suite on Robinhood Mainnet
bun run demo:fleet-pro

# Run M2M x402 Facilitator & Paymaster gasless payment tests
bun run demo:machine-pay

# Interactive Talos Kill Switch emergency console demo
bun run demo:killswitch

# Sync Foundry broadcast artifacts and ABIs to @heph/shared
bun run sync <ContractName>
```

### Monorepo Quality Gates

```bash
# 1. Strict TypeScript check across all 4 packages (zero errors)
bun run typecheck

# 2. ESLint check (zero errors, zero warnings)
bun run lint

# 3. Prettier style verification
bun run format:check

# 4. Next.js 15 production build verification
bun run build
```

---

## 9. Security Model & Risk Controls

1. **Non-Exportable Physical Keys:** Machine hardware keys are generated inside TPM 2.0 or Secure Element chips. The private key cannot be extracted through physical memory inspection or software dumping.
2. **Session Key Isolation:** Hardware keys operate exclusively as ephemeral session keys. They hold zero asset custody and cannot alter contract ownership or fleet policies.
3. **Talos Policy Invariants:** Daily USDG outflow caps (`dailyUsdgOutCap`) and per-swap caps (`maxUsdgOutPerSwap`) are enforced on-chain. Even if a machine firmware is compromised, loss is strictly bounded.
4. **Instant Emergency Kill Switch:** Operators or appointed guardian accounts can execute `freezeMachine` or `freezeFleet` in a single transaction, immediately blocking all swap and payment activity.
5. **Fail-Closed Private Pool (Stage 2, testnet):** The Uniswap v4 pool accepts calls exclusively from `HephRouter`. Public routers cannot interact with the pool.
6. **Zero Raw Private Keys in Repositories:** No private keys, deployer secrets, or mock mainnet credentials exist in version control or browser bundles.

### Reporting a Vulnerability

Found a bug? Please report it privately. See [SECURITY.md](SECURITY.md).

---

## 10. Official Links & License

- **Web Application:** [https://www.hephfleet.tech](https://www.hephfleet.tech)
- **Official X / Twitter:** [@heph_ai](https://x.com/heph_ai)
- **Security reports:** [SECURITY.md](SECURITY.md)
- **License:** Distributed under the [MIT License](LICENSE).
