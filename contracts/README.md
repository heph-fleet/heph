# Contracts (Foundry)

The primary toolchain of this project is [Foundry](https://book.getfoundry.sh/). All
HEPH contracts are written in `src/`, tested with `forge test`, and
deployed with `forge script` ([ADR-001](../docs/plans/decisions/ADR-001-contract-toolchain.md)).

## Layout

```text
contracts/
├── src/                  # Solidity contract sources
├── test/                 # Solidity unit/fuzz/invariant tests (*.t.sol)
├── script/               # deploy & operations (forge script)
├── lib/                  # Foundry dependencies (git submodule)
├── foundry.toml
└── out/                  # build artifacts; ABI sync source (not committed)
```

## Dependencies

Contract dependencies are installed as submodules in `lib/`:

| Package | Source | Notes |
|---|---|---|
| `forge-std` | `foundry-rs/forge-std` | Tests & scripts |
| `v4-core` | `Uniswap/v4-core` | **Pinned to commit `bea7f6d1`**, not tag `v4.0.0` |
| `v4-periphery` | `Uniswap/v4-periphery` | `ImmutableState`, router, etc. |
| `v4-hooks-public` | `Uniswap/v4-hooks-public` | **Source of `BaseHook`** |

`BaseHook` no longer exists in the latest `v4-periphery`. The official `v4-periphery`
README points hook authors to
`v4-hooks-public/src/base/BaseHook.sol`. That `BaseHook` imports
`PoolOperation.sol`, which does not exist in the `v4-core` tag `v4.0.0`, so
`v4-core` is pinned to commit `bea7f6d1c11cd5dc4f0d5151ffa37a1c239feee6`.

After cloning:

```bash
git submodule update --init --recursive
```

## Commands

From the `contracts` folder:

```bash
forge build                  # compile
forge test                   # unit + fuzz + invariant
forge fmt --check            # check formatting
forge script script/DeployCounter.s.sol:DeployCounter   # simulate deploy
```

From the workspace root:

```bash
bun run contracts:build      # alias -> forge build
bun run contracts:test       # alias -> forge test
bun run contracts:fmt:check  # alias -> forge fmt --check
```

Current tests: `Counter.t.sol` (3 tests) and `BaseHook.t.sol` (1 smoke test).
Both prove that the toolchain and the v4 dependencies can be compiled; they are not
the HEPH implementation.

## Deploy

Create a burner wallet dedicated to testnet, fund it from the faucet
`faucet.testnet.chain.robinhood.com`, then store the private key in the
(encrypted) Foundry keystore:

```bash
cast wallet import deployer-testnet --interactive
cast wallet list
```

Deploy to testnet:

```bash
forge script script/DeployCounter.s.sol:DeployCounter \
  --rpc-url robinhood_testnet \
  --account deployer-testnet \
  --broadcast \
  -vvv
```

The private key **must not** be written in files, shell history, or chat. For
explorer verification, fill in `[etherscan]` in `foundry.toml` once the explorer URL
and testnet API key are confirmed, then add `--verify`.

After deploying, Foundry writes
`broadcast/<Script>.s.sol/<chainId>/run-latest.json`. The `broadcast/` folder
**must be committed** because `scripts/sync-contracts.mjs` reads it to
copy addresses into `shared/`. The `out/` folder is not committed.

```bash
cd ..
bun run sync Counter
```

## Adding a chain

1. Register the chain in `../shared/chains/index.ts` (used by the frontend/backend).
2. Add `[rpc_endpoints]` in `foundry.toml`.
3. Deploy, then run `bun run sync <ContractName>` from the root.
