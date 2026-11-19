# Shared Layer

This workspace contains code shared between the **frontend**, **backend**, and utility scripts.

All contract addresses and chain data live here so the project has a *single source of truth*.

## Structure

- `chains/index.ts` - List of supported (EVM) networks. Imported by the wagmi frontend.
- `contracts/abis/` - TypeScript ABIs (generated automatically by the sync script).
- `contracts/addresses.ts` - Contract addresses per chain ID (generated automatically).
- `types/` - TypeScript types shared by the frontend & backend.

Do not edit the files inside `contracts/` manually. Those files are overwritten every time you run `bun run sync`.
