# @heph/frontend — Dark Brutalist Web Application

The official web frontend for the **HEPH** (*Hook for Embodied Physical Hardware*) autonomous financial protocol, built on **Next.js 15 App Router** and styled in an industrial **Dark Brutalist** aesthetic.

## Tech Stack & Architecture

- **Framework:** Next.js 15 (App Router, React 19)
- **Styling:** Tailwind CSS with Dark Brutalist design tokens (`#050505` bg, `#EDE8DF` ink, `#FF5A1F` hot, `#1E1C1A` line)
- **Typography:** `Big Shoulders Display`, `Geist`, `Geist Mono`
- **3D & Visuals:** Three.js WebGL Molten Scene (`MoltenScene.tsx`), Grain Overlay (`GrainOverlay.tsx`), 3D card tilt & magnetic buttons
- **Web3 & Wallet:** `@rainbow-me/rainbowkit` + `wagmi` + `viem` with EIP-6963 multi-wallet discovery (MetaMask, Phantom, Rabby, WalletConnect) and custom Dark Brutalist styling (`rainbowTheme.ts`)
- **Authentication:** SIWE (EIP-4361 Sign-In with Ethereum)

## Route Architecture (20 Compiled Routes)

The application compiles 20 static and dynamic routes in production:

| Route | Purpose |
|---|---|
| `/` | Landing page — narrative "Money for Physical AI" across 11 interactive sections |
| `/fleet` | Fleet Pro Dashboard — overview, active units, billing, metrics |
| `/fleet/[machineId]` | Machine detail & interactive telemetry HUD |
| `/fleet/settings` | Operator fleet configurations & session key management |
| `/machines` | Machine registry browser & catalog |
| `/machines/[machineId]` | Individual machine telemetry & audit record |
| `/passport` | Machine Passport Hub & verification registry |
| `/passport/[id]` | Machine Passport profile with Omnichain LZ V2 verification badge |
| `/campaign` | Machine Passport Campaign & operator leaderboard |
| `/admin/campaign` | Campaign administrative dashboard & dispute resolution |
| `/demo/charger` | Interactive M2M EV Charger payment simulation (HTTP 402 Facilitator) |
| `/map` | Global interactive node & machine location map |
| `/stake` | $HEPH Forge Staking & tier qualification portal |
| `/burn` | Real-time burn counter & buyback telemetry |
| `/pilot` | Operator pilot onboarding & hardware application portal |
| `/docs` | Comprehensive documentation portal |
| `/docs/omnichain` | Omnichain Machine Passport architecture documentation |
| `/docs/quickstart` | Machine onboarding & SDK quickstart guide |
| `/legal` | Terms of service, operator guidelines, & legal compliance |
| `not-found` | Industrial 404 error page |

## Commands

```bash
bun run dev          # Start Next.js development server (port 3000)
bun run build        # Production build & route compilation
bun run start        # Start Next.js production server
bun run test         # Run frontend test suite (Bun test)
bun run lint         # ESLint checking
```
