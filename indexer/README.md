# @heph/indexer

On-chain event indexer workspace for the HEPH protocol, built on **Ponder** ([ADR-002](../docs/plans/decisions/ADR-002-indexer-framework.md)).

## Characteristics
- **Runtime:** Node.js 22 LTS
- **Database:** PostgreSQL (schema `ponder`, separate from the backend-owned `app` schema)
- **Framework:** Ponder (^0.7.17)
- **Multi-Chain Awareness:** Supports Robinhood Testnet (46630), Robinhood Mainnet (4663), and local Anvil (31337)

## Indexed Protocol Contracts & Events

Ponder indexes state transitions and emits historical event records for:

| Contract | Indexed Events |
|---|---|
| `MachineRegistry` | `MachineRegistered`, `MachineSignerRotated`, `MachineFrozen`, `MachineUnfrozen`, `FleetFrozen`, `FleetUnfrozen`, `SpendingPolicyUpdated` |
| `HephAccountFactory` | `AccountCreated` |
| `HephHook` | `Forged` (burn telemetry), dynamic fee swap volume, tier transitions |
| `HephRouter` | `SwapExecuted` |
| `HephPaymaster` | `GasCharged`, `CreditDeposited`, `CreditWithdrawn` |
| `HephStake` | `Staked`, `UnbondRequested`, `Withdrawn`, `Slashed` |
| `BurnVault` | `Forged` ($HEPH burn events) |
| `SurplusSweeper` | `SurplusSwept`, `MachineSweeperConfigUpdated` |
| `FleetSubscription` | `Subscribed`, `Cancelled`, `BillingCollected` |

## Commands

```bash
# Run the indexer development server
bun run dev

# Generate TypeScript type code from ponder.schema.ts
bun run codegen

# Build indexer artifacts
bun run build

# Start in a production environment
bun run start
```
