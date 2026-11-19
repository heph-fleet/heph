<div align="center">
  <img src="frontend/public/brand/heph-mark.png" alt="HEPH Logo" width="120" />
  <h1>HEPH ($HEPH)</h1>
  <p><strong>Hook for Embodied Physical Hardware</strong></p>
  <p>Autonomous machine identity, capped ERC-4337 session keys, and private Uniswap v4 pools on Robinhood Chain.</p>

  <p>
    <a href="#8-automated-verification--testing"><img src="https://img.shields.io/badge/Typecheck-Passing-22c55e.svg?style=flat-square" alt="Typecheck"></a>
    <a href="#8-automated-verification--testing"><img src="https://img.shields.io/badge/Foundry-156%20Passed-blue.svg?style=flat-square" alt="Foundry"></a>
    <a href="#8-automated-verification--testing"><img src="https://img.shields.io/badge/Backend%20Tests-31%20Passed-purple.svg?style=flat-square" alt="Backend Tests"></a>
    <a href="https://robinhoodchain.blockscout.com"><img src="https://img.shields.io/badge/Robinhood%20Chain-Mainnet%204663-FF5A1F.svg?style=flat-square" alt="Robinhood Chain Mainnet"></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square" alt="License"></a>
  </p>

  <p>
    <a href="https://www.hephfleet.tech"><strong>Web Application</strong></a> •
    <a href="https://heph-backend-production.up.railway.app/health"><strong>Gateway API</strong></a> •
    <a href="https://x.com/heph_ai"><strong>Official X (@heph_ai)</strong></a> •
    <a href="https://robinhoodchain.blockscout.com"><strong>Block Explorer</strong></a>
  </p>
</div>

---

> [!IMPORTANT]
> **Current Mainnet Status (Stage 1 Deployed):**  
> Core identity, account abstraction, and treasury contracts are deployed and verified on **Robinhood Chain Mainnet (Chain ID `4663`, block `100188610`)**: `MachineRegistry`, `HephAccountFactory`, `HephPaymaster`, and `SurplusSweeper`.  
> Stage 2 contracts (the private Uniswap v4 pool and `HephHook`) are implemented, covered by 162 automated unit, fuzz, and invariant tests, and deployed on **Robinhood Testnet (Chain ID `46630`)**. They are not yet deployed on mainnet and await the Pons V2 `$HEPH` token launch. **No external third-party audit has been completed yet** (planned before any mainnet launch of Stage 2).  
> The `PoolManager` below (`0x326a…0bad2`) is a **HEPH-operated, isolated Uniswap v4 PoolManager** whose owner is the HEPH Safe multisig (2-of-3). It is not Uniswap Labs' canonical deployment.  
> The Next.js 15 App Router web application is live at `https://www.hephfleet.tech` and the Hono REST API gateway is live on Railway.

---

## Table of Contents

- [1. Overview & Core Concept](#1-overview--core-concept)
- [2. System Architecture & Data Flow](#2-system-architecture--data-flow)
- [3. Feature Matrix & Production Status](#3-feature-matrix--production-status)
- [4. Live Contract Registry](#4-live-contract-registry)
  - [Robinhood Chain Mainnet: Chain ID 4663](#robinhood-chain-mainnet--chain-id-4663)
  - [Robinhood Testnet Rehearsal: Chain ID 46630](#robinhood-testnet-rehearsal--chain-id-46630)
- [5. Hardware Integration & Forge SDK](#5-hardware-integration--forge-sdk)
- [6. Monorepo Structure](#6-monorepo-structure)
- [7. Local Development & Setup](#7-local-development--setup)
- [8. Automated Verification & Testing](#8-automated-verification--testing)
- [9. Security Model & Risk Controls](#9-security-model--risk-controls)
- [10. Official Links & License](#10-official-links--license)

---

## 1. Overview & Core Concept

**HEPH** takes its inspiration from *Hephaestus*, the Greek artisan god who forged the first autonomous automatons: the Golden Maidens that moved with thought, and Talos, the bronze guardian of Crete.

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
5. **Private Uniswap v4 Machine Pool:** Hardware swaps are routed strictly through `HephRouter` into a private Uniswap v4 pool guarded by `HephHook`. The hook evaluates EIP-712 cryptographic signatures, nonce replays, policy limits, and reputation fee tiers before allowing any token swap.

---

## 2. System Architecture & Data Flow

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
| **BurnVault** | Protocol fee buyback and burn emitting `Forged(uint256)` | Testnet (46630) | 🧪 **Rehearsed** |
| **Fleet Pro Dashboard** | Operator SIWE authentication, policy management, kill switch | `hephfleet.tech` | ✅ **Active** |
| **The Forge Map** | 2D/3D hardware radar telemetry and node clustering | `hephfleet.tech` | ✅ **Active** |
| **Machine Passport** | Public verifiable machine identity and transaction history | `hephfleet.tech` | ✅ **Active** |
| **Forge Client SDK** | TypeScript, Python, and ROS2 client runtime | npm workspace | ✅ **Active** |
| **Pons V2 $HEPH Token** | Bonding curve liquidity graduation and creator tax split | Robinhood Chain | 🟠 **Pending WK 10** |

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
| **PoolManager (HEPH Isolated, Stage 1)** | `0x326a62455701a78b80dd1735e6796f9ab1a0bad2` | [View on Blockscout](https://robinhoodchain.blockscout.com/address/0x326a62455701a78b80dd1735e6796f9ab1a0bad2) |
| **Paxos USDG (Official)** | `0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168` | [View on Blockscout](https://robinhoodchain.blockscout.com/address/0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168) |
| **ERC-4337 EntryPoint v0.7**| `0x0000000071727De22E5E9d8BAf0edAc6f37da032` | [View on Blockscout](https://robinhoodchain.blockscout.com/address/0x0000000071727De22E5E9d8BAf0edAc6f37da032) |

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
| **MockUSDG** | `0x4b40a882fbdbac52e30865e5d730a996bf5805a2` | [View on Testnet Explorer](https://explorer.testnet.chain.robinhood.com/address/0x4b40a882fbdbac52e30865e5d730a996bf5805a2) |

---

## 5. Hardware Integration & Forge SDK

The Forge client SDK (`@heph/forge-sdk`) enables embedded systems to onboard in minutes:

```bash
# Install the Forge SDK in your hardware runtime
bun add @heph/forge-sdk
```

### Initializing a Hardware Session Key

```typescript
import { ForgeClient, TpmKeyStore } from "@heph/forge-sdk";

// 1. Initialize hardware-sealed keystore via TPM 2.0 or Secure Element
const keystore = new TpmKeyStore({
  devicePath: "/dev/tpmrm0",
  keyHandle: "0x81010001",
});

// 2. Connect client to Robinhood Chain
const client = new ForgeClient({
  chainId: 4663,
  keystore,
  rpcUrl: "https://rpc.robinhoodchain.com",
});

// 3. Prepare and sign a swap intent for machine revenue
const { hookData, swapTx } = await client.prepareSwapIntent({
  machineId: "DLV-ROBOT-0417",
  tokenIn: "0x...", // reward asset
  tokenOut: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168", // USDG
  amountIn: 1000000n,
  minAmountOut: 995000n,
  recipient: client.machineAccountAddress,
});
```

---

## 6. Monorepo Structure

```text
.
├── contracts/          # Pure Foundry toolchain (Solidity 0.8.34, v4-core, BaseHook)
│   ├── src/            # MachineRegistry, HephHook, HephRouter, HephPaymaster, BurnVault
│   ├── test/           # Unit, fuzzing, and invariant tests (162 tests passing)
│   └── script/         # Mainnet stage 1 and testnet stage 2 deployment scripts
├── frontend/           # Next.js 15 App Router (React 19, TypeScript, Tailwind CSS v4)
│   └── src/
│       ├── app/        # Pages: /, /fleet, /passport, /map, /stake, /burn, /pilot
│       ├── components/ # Ambient WebGL MoltenScene, SwarmFleet engine, UI blocks
│       ├── providers/  # WalletContext, Web3Provider, ThemeContext (Dark Brutalist)
│       └── lib/        # API clients, custom wallet connectors, viem client configs
├── backend/            # Hono REST API, EIP-4361 SIWE session management, Bun runtime
│   ├── src/routes/     # /api/machines, /api/fleets, /api/auth, /api/billing, /v1/charge
│   ├── src/services/   # x402 Facilitator, Keeper monitoring, payment rails
│   └── src/db/         # Drizzle ORM schema and PostgreSQL migrations
├── indexer/            # Ponder real-time event indexing for Robinhood Chain (port 42069)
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
git clone https://github.com/heph-protocol/heph.git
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
- `NEXT_PUBLIC_HEPH_TOKEN_ADDRESS`: Official $HEPH token address once deployed.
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

Every commit and pull request must pass the automated test suites:

### Smart Contract Suite (Foundry)

```bash
# Run all 162 unit, fuzz, and stateful invariant tests
bun run contracts:test

# Verify Solidity formatting
bun run contracts:fmt:check

# Compile contracts
bun run contracts:build
```

### Backend Integration Tests

```bash
# Run 31 API, SIWE auth, and x402 Facilitator integration tests
bun run test:backend
```

### Forge SDK Tests

```bash
# Run 13 hardware keystore, EIP-712, and TPM signing tests
bun run test:sdk
```

### Monorepo Quality Gates

```bash
# 1. Strict TypeScript check across all 4 packages (zero errors)
bun run typecheck

# 2. ESLint check (zero errors, zero warnings)
bun run lint

# 3. Prettier style verification
bun run format:check

# 4. Next.js 15 production build verification (16 static & dynamic routes)
bun run build
```

---

## 9. Security Model & Risk Controls

1. **Non-Exportable Physical Keys:** Machine hardware keys are generated inside TPM 2.0 or Secure Element chips. The private key cannot be extracted through physical memory inspection or software dumping.
2. **Session Key Isolation:** Hardware keys operate exclusively as ephemeral session keys. They hold zero asset custody and cannot alter contract ownership or fleet policies.
3. **Talos Policy Invariants:** Daily USDG outflow caps (`dailyUsdgOutCap`) and per-swap caps (`maxUsdgOutPerSwap`) are enforced on-chain. Even if a machine firmware is compromised, loss is strictly bounded.
4. **Instant Emergency Kill Switch:** Operators or appointed guardian accounts can execute `freezeMachine` or `freezeFleet` in a single transaction, immediately blocking all swap and payment activity.
5. **Fail-Closed Private Pool:** The Uniswap v4 pool accepts calls exclusively from `HephRouter`. Public routers cannot interact with the pool.
6. **Zero Raw Private Keys in Repositories:** No private keys, deployer secrets, or mock mainnet credentials exist in version control or browser bundles.

---

## 10. Official Links & License

- **Web Application:** [https://www.hephfleet.tech](https://www.hephfleet.tech)
- **Official X / Twitter:** [@heph_ai](https://x.com/heph_ai)
- **License:** Distributed under the [MIT License](LICENSE).
