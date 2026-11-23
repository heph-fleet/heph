# Contracts (Foundry)

The primary toolchain of this project is [Foundry](https://book.getfoundry.sh/). All
HEPH contracts are written in `src/`, tested with `forge test`, and
deployed with `forge script` ([ADR-001](../docs/plans/decisions/ADR-001-contract-toolchain.md)).

## Layout

```text
contracts/
├── src/                  # Solidity contract sources (14 contracts)
├── test/                 # Solidity unit/fuzz/invariant tests (*.t.sol, 15 suites, 178 tests)
├── script/               # Deploy & operational scripts (forge script)
├── lib/                  # Foundry dependencies (git submodule)
├── foundry.toml
└── out/                  # Build artifacts; ABI sync source (not committed)
```

## Contract Suite (14 Core & OApp Contracts)

1. `MachineRegistry.sol` — ERC-721 machine identities, session keys, and Talos spending caps.
2. `HephAccount.sol` — ERC-4337 v0.7 smart contract machine account.
3. `HephAccountFactory.sol` — CREATE2 deterministic account deployment factory.
4. `HephPaymaster.sol` — ERC-4337 v0.7 gas paymaster with USDG credit model.
5. `HephRouter.sol` — Stateless router routing EIP-712 swaps to Uniswap v4.
6. `HephHook.sol` — Uniswap v4 Hook implementing Talos Policy, Kill Switch, and dynamic fees.
7. `BurnVault.sol` — Deflationary fee burning vault for $HEPH.
8. `CreatorFeeSplitter.sol` — Revenue sharing for Pons V2 creator fees.
9. `HephStake.sol` — Staking protocol for machine operators and Forge Tiers.
10. `SurplusSweeper.sol` — Sweeper collecting and routing operational surpluses.
11. `FleetSubscription.sol` — Recurring subscription billing contract for fleets.
12. `PoolSeeder.sol` — Operational contract/script for initializing v4 liquidity pools.
13. `PassportBroadcaster.sol` — LayerZero V2 OApp broadcaster on Robinhood Chain (EID 30348).
14. `PassportMirror.sol` — LayerZero V2 OApp mirror on Arbitrum One (EID 30110).

## Dependencies

Contract dependencies are installed as submodules in `lib/`:

| Package | Source | Notes |
|---|---|---|
| `forge-std` | `foundry-rs/forge-std` | Tests & scripts |
| `v4-core` | `Uniswap/v4-core` | Pinned to commit `bea7f6d1` |
| `v4-periphery` | `Uniswap/v4-periphery` | `ImmutableState`, router utilities |
| `v4-hooks-public` | `Uniswap/v4-hooks-public` | Source of `BaseHook` |
| `openzeppelin-contracts` | `OpenZeppelin/openzeppelin-contracts` | ERC-721, ERC-20, cryptography, security |

After cloning:

```bash
git submodule update --init --recursive
```

## Testing & Quality Assurance

All contracts are verified with **178 passing tests** across 15 test suites in Foundry:
- Unit tests for every contract
- Fuzz testing on fee calculations, caps, and swap routing
- 17 formal stateful invariant tests (`INV-01` through `INV-17`) in `Invariant.t.sol`
- 14 LayerZero V2 Omnichain cross-chain messaging tests in `PassportOmnichain.t.sol`

```bash
# Run all tests
forge test

# Run tests with detailed traces
forge test -vvv

# Check Solidity formatting
forge fmt --check
```

From the workspace root:

```bash
bun run contracts:build      # alias -> forge build
bun run contracts:test       # alias -> forge test
bun run contracts:fmt:check  # alias -> forge fmt --check
```

## Deployments

Deployment scripts live in `contracts/script/`:
- `DeployTestnetWithMock.s.sol` — Full atomic deployment on Robinhood Testnet (Chain ID 46630)
- `DeployMainnetStage1.s.sol` — Mainnet Stage 1 Core (Safe 2-of-3, Registry, Factory, Paymaster, Sweeper)
- `DeployMainnetStage2.s.sol` — Mainnet Stage 2 Tokenomics & Pool (pending $HEPH token on Pons V2)
- `DeployOmnichainMainnet.s.sol` — Mainnet PassportBroadcaster (LayerZero V2 OApp)
- `DeployOmnichainArbitrum.s.sol` — Arbitrum One PassportMirror (LayerZero V2 OApp)
- `SeedPool.s.sol` — Initial liquidity seeding for Uniswap v4 pools

After deploying, Foundry writes `broadcast/<Script>.s.sol/<chainId>/run-latest.json`.
Sync the ABI and addresses to `@heph/shared`:

```bash
cd ..
bun run sync <ContractName>
```
