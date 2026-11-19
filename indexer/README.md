# @heph/indexer

On-chain event indexer workspace for the HEPH protocol, built on **Ponder** ([ADR-002](../docs/plans/decisions/ADR-002-indexer-framework.md)).

## Characteristics
- **Runtime:** Node.js 22 LTS
- **Database:** PostgreSQL (schema `ponder`, separate from the backend-owned `app` schema)
- **Framework:** Ponder (^0.7.17)

## Commands
```bash
# Run the indexer dev server
bun run dev

# Generate TypeScript type code
bun run codegen

# Start in a production environment
bun run start
```
