# Security Policy

HEPH contracts hold real funds on Robinhood Chain Mainnet. If you find a vulnerability, please tell us privately first.

## How to report

Email **forge@hephfleet.tech** with the subject line `SECURITY`.

Please include:

- What is affected: contract name and address, backend route, SDK function, or web page.
- Steps to reproduce, or a proof of concept. A Foundry test or a fork-test script is ideal.
- What an attacker could gain, and what it would cost them.
- Your contact details and, if you want credit, the name to use.

Please do **not** open a public GitHub issue or pull request, or post on social media, for a security problem.

## What happens next

We aim to acknowledge a report within 3 business days and to keep you updated until it is resolved. These are targets, not guarantees. This is a small team.

We ask that you give us reasonable time to fix the problem before you publish details. If the issue puts user funds at risk, we may freeze affected machines or fleets first, and we will say so publicly once it is safe.

## Scope

In scope:

- Smart contracts in [`contracts/src/`](contracts/src/) that are deployed on Robinhood Chain Mainnet (4663), Arbitrum One (42161), or Robinhood Testnet (46630). The addresses are in the [README](README.md#4-live-contract-registry).
- The backend API (`backend/`), the indexer (`indexer/`), and the web application (`frontend/`).
- The Forge SDKs (`sdk/`, `sdk-python/`).

Out of scope:

- Third-party contracts and services (Uniswap, LayerZero, Pons, Paxos, Blockscout, vendors listed in the Bazaar). Report those to their own teams.
- Social engineering, phishing, or physical attacks against HEPH team members.
- Denial-of-service and volumetric attacks.
- Findings that need a compromised owner, guardian, or multisig signer key.
- Reports from automated scanners with no demonstrated impact.

## Testing rules

- Do not test against other people's machines, accounts, or funds.
- If you need to test on-chain, use Robinhood Testnet or a local fork of mainnet. Do not send exploit transactions to mainnet.
- Do not access, change, or keep user data beyond what is needed to show the problem.

If you act in good faith and follow these rules, we will not take legal action against you for your research.

## Security practices

- Machine keys live in hardware (TPM 2.0 / Secure Element) and act only as capped session keys.
- Spending caps and the kill switch are enforced on-chain.
- Treasury and admin roles are held by a multisig, not a single key.
- Contracts are covered by unit, fuzz, and invariant tests, and CI runs on every pull request.
- There is no bug bounty program at this time. We are happy to credit you in the fix notes.

## Supported versions

Only the code on the `main` branch and the contracts listed in the README are supported. Older contract versions that are no longer listed (for example `HephAccountFactoryV2`) receive no fixes.
