# `@heph/anamnesis` — Verifier for HEPH Anamnesis

**Anamnesis: the memory layer for Physical AI.**  
*Every machine remembers. Nothing gets rewritten.*

In HEPH, memory means a machine's verifiable history: what it did, what it paid, when it was stopped and why. It is not an AI model's recall. It is the record that AI, operators, insurers and auditors can trust.

## Independent CLI Verification

Verify a live machine directly against **Robinhood Chain (Chain ID 4663)** RPC roots without trusting any HEPH backend API for truth:

```bash
npx @heph/anamnesis verify --machine HEPH-REF-001 --rpc https://rpc.mainnet.chain.robinhood.com
```

Verify an air-gapped offline JSONL export + roots snapshot:

```bash
npx @heph/anamnesis verify --file export-heph-ref-001.jsonl --offline-roots roots.json
```

## What It Verifies

1. **Record Hash Re-computation:** Canonicalizes payload (RFC 8785), verifies `payloadHash = keccak256(salt || canonical)` and `recordHash`.
2. **Gapless Hash Chain:** Ensures `seq` starts at 1 with zero gaps and every `prevHash` matches the prior record hash.
3. **2-Tier Merkle Proofs:** Verifies `recordHash -> machineRoot -> machineLeaf -> epochRoot` (OpenZeppelin sorted-pair compatible).
4. **Direct On-Chain Anchor Comparison:** Queries `AnamnesisAnchor.epochs(epoch)` directly from the Robinhood Chain RPC (or `roots.json` offline).
5. **On-Chain Source Verification:** Matches `sourceRef = keccak256(chainId, txHash, logIndex)` against the transaction receipt on-chain.
6. **Crypto-Shredding Support:** When an entry has been erased upon operator request with a `CORRECTION` record, reports `payload erased` while preserving full chain validity.

## Claim Boundaries

- **Tamper-evident, anchored on Robinhood Chain.** Robinhood Chain is a rollup at Stage 0; see L2BEAT for its trust assumptions.
- **Designed to support machine logging requirements.** Not legal advice.

## License

MIT
