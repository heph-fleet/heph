// Release data shared by /roadmap, /changelog and the RSS feed.
//
// Rules:
// - Only releases that are live, each with onchain proof.
// - `releasedAt` is the UTC date of the release's proof transaction.
// - Published entries are never removed or silently rewritten; add a `corrections` note.
// - Contract addresses are not stored here: they come from `@heph/shared/contracts`.

export type ReleaseStage = "live";

export interface ReleaseContract {
  /** Contract name as registered in the address SSOT. */
  name: string;
  chainId: number;
  deployTx: `0x${string}`;
}

export interface ReleaseProof {
  label: string;
  chainId: number;
  tx: `0x${string}`;
}

export interface Release {
  version: string;
  name: string;
  stage: ReleaseStage;
  /** ISO date (YYYY-MM-DD, UTC). */
  releasedAt: string;
  summary: string;
  contracts: ReleaseContract[];
  proofs: ReleaseProof[];
  /** Each note reads "Updated DD Mon YYYY: …". */
  corrections?: string[];
}

const ROBINHOOD = 4663;
const ARBITRUM = 42161;

export const releases: Release[] = [
  {
    version: "v2.1",
    name: "Hire",
    stage: "live",
    releasedAt: "2026-12-07",
    summary:
      "Hire: machines hiring machines. A buyer machine locks USDG in an onchain escrow for one job. The payment is released when the delivered result hash matches the hash the buyer asked for, and anyone can return it to the buyer if no result arrives in time. Limits are 0.50 USDG per job and 10 USDG in escrow at once. The contract matches hashes; it does not check the work itself. In this phase disputes are resolved by the HEPH Safe. Participants are on an allowlist. No independent review and no external audit yet.",
    contracts: [
      {
        name: "HireRegistry",
        chainId: ROBINHOOD,
        deployTx: "0x548ef4f0e8bdd8dc8a9f5becbd909ecc5e2a256710d6b2b115e1a81a9c6be6e8",
      },
      {
        name: "HireEscrow",
        chainId: ROBINHOOD,
        deployTx: "0xf7ad01565bc8a65dd262b87fba09024c1db0f69b0561f6d7be2a202d02e963b8",
      },
    ],
    proofs: [
      {
        label: "Hire: payment locked in escrow",
        chainId: ROBINHOOD,
        tx: "0x13a161469bdc427eac4870d605ad99f0d73d70dab2026b176644c7e5c7a087a9",
      },
      {
        label: "Result matched: payment released",
        chainId: ROBINHOOD,
        tx: "0x3e14984530348016e838ce43d32e641c535f1eaa4eb57b08d1168992f21549ac",
      },
      {
        label: "Freeze by operator",
        chainId: ROBINHOOD,
        tx: "0xe5061c7d5ce935e6464021340bafcbcda8bac41dd6d4ee0d3b2d378155a71a9a",
      },
      {
        label: "No result in time: refund to the buyer",
        chainId: ROBINHOOD,
        tx: "0xb8d6226716988a087a2382c3b919818ac5fa246b5620a6062a16281ddd7f32b2",
      },
    ],
  },
  {
    version: "v2.0.1",
    name: "Stats",
    stage: "live",
    releasedAt: "2026-12-07",
    summary:
      "HEPH in numbers. A public page and API where every figure is computed from Robinhood Chain and HEPH records, and links to its source.",
    contracts: [],
    proofs: [
      {
        label: "Machine purchase counted on the page",
        chainId: ROBINHOOD,
        tx: "0x2f3053733472a934928736b1dbbae181e41f5fc33948a20db765614c66864590",
      },
      {
        label: "Payment refused, found on the chain",
        chainId: ROBINHOOD,
        tx: "0x30c5a8011445f7226a46c19862da4cb0d4d5febd15c0bdad5e878f8853a1135d",
      },
      {
        label: "Records anchored in an epoch",
        chainId: ROBINHOOD,
        tx: "0x621f750a329e88dabedad942cf9dbf6ba05b8352035375af02d8cd89da079621",
      },
    ],
  },
  {
    version: "v2.0",
    name: "Bazaar",
    stage: "live",
    releasedAt: "2026-12-04",
    summary:
      "Bazaar: where machines shop. Machines pay vendors from their own accounts, with limits per vendor that their operator sets. Every purchase is onchain.",
    contracts: [
      {
        name: "HephAccountFactoryV3",
        chainId: ROBINHOOD,
        deployTx: "0x2e39340ce3c4a7bec41ba6e370a3b43a27324171d502373c755d931781fa8bbb",
      },
    ],
    proofs: [
      {
        label: "Machine purchase",
        chainId: ROBINHOOD,
        tx: "0xd4f041d547d605e64a0e1e3aca3935841b4cc4703bf7798fcaf1e6453477f36c",
      },
      {
        label: "Payment above the limit, refused",
        chainId: ROBINHOOD,
        tx: "0x4549ceba1ac9b94964eb9fa768f11821dee3c595c38e891a460945a381f4a188",
      },
      {
        label: "Freeze by operator",
        chainId: ROBINHOOD,
        tx: "0x3188a1d52d4e04892239f4593375536ac04cc2c86b3054edac5e3ba6a750494a",
      },
    ],
  },
  {
    version: "v1.8",
    name: "Simulator",
    stage: "live",
    releasedAt: "2026-12-01",
    summary:
      "A virtual robot that pays with real transactions from its own capped account. Try to hijack it and Sentinel freezes it onchain. Demo limits are enforced by the HEPH backend.",
    contracts: [],
    proofs: [
      {
        label: "Robot payment",
        chainId: ROBINHOOD,
        tx: "0x9156b71889fa714da0feeb3365680baf4b0232f851cdc1b3454a3611773fc1c8",
      },
      {
        label: "Freeze by Sentinel",
        chainId: ROBINHOOD,
        tx: "0xe4811a16ffa0b4b82045759defb2da64dde175696d2f65ac488568ee74396aa5",
      },
      {
        label: "Release by operator",
        chainId: ROBINHOOD,
        tx: "0x7b7db1386618b36e87fe715cbbc649dfd6913c589c50ead5debb4acc2867383f",
      },
    ],
  },
  {
    version: "v1.7",
    name: "Histor",
    stage: "live",
    releasedAt: "2026-11-27",
    summary:
      "Machines sign their own firmware and health statements with a registered witness key, and a record API and read-only MCP serve them with Merkle proofs. Software-signed today.",
    contracts: [],
    proofs: [
      {
        label: "Witness key registered",
        chainId: ROBINHOOD,
        tx: "0xd7c44a28c4a219278f2e03846320aac94a2bde132488a1edd1d66753212e3915",
      },
      {
        label: "Attested records anchored",
        chainId: ROBINHOOD,
        tx: "0xc93e202a68cd9f14c5ba5b1dfab0c3fae6fc8611c9afd45c4dc2462e0e6a6c14",
      },
    ],
  },
  {
    version: "v1.6",
    name: "Anamnesis",
    stage: "live",
    releasedAt: "2026-11-26",
    summary:
      "A memory layer: each machine's history is hash-chained, and its Merkle roots are anchored on Robinhood Chain.",
    contracts: [
      {
        name: "AnamnesisAnchor",
        chainId: ROBINHOOD,
        deployTx: "0x67573ab332da60274fee920bf8276953acbc95b18a2550d7cc8d9734feec3a2b",
      },
    ],
    proofs: [
      {
        label: "Epoch 1 anchored",
        chainId: ROBINHOOD,
        tx: "0xadda2dcb747e8fff6cad5542d7e7e54b9273ac215ccd8e4f4bdbfaf1703d4361",
      },
    ],
  },
  {
    version: "v1.5",
    name: "Sentinel",
    stage: "live",
    releasedAt: "2026-11-25",
    summary:
      "The kill switch that presses itself: automatic, freeze-only, opt-in. Reference devices only until external audit.",
    contracts: [
      {
        name: "SentinelGuardianModule",
        chainId: ROBINHOOD,
        deployTx: "0xfc03fda37f112cde8486649428bd72cfc660b4b3411749d9a46fbee4402a1362",
      },
    ],
    proofs: [
      {
        label: "Automatic freeze",
        chainId: ROBINHOOD,
        tx: "0xa12f7a97a7566af111b4da6c5a03699d50876a6d8d6001c5b8f8f675a3c4bb7f",
      },
    ],
  },
  {
    version: "v1.4",
    name: "Anvil",
    stage: "live",
    releasedAt: "2026-11-21",
    summary:
      "A dashboard where operators manage their machines without a CLI: status, spending limits, freeze and CSV export.",
    contracts: [],
    proofs: [
      {
        label: "Freeze",
        chainId: ROBINHOOD,
        tx: "0xfb4341cb00a206e3cc25f3d60060d97115fedb362515ae65f211f3a1c15781e6",
      },
      {
        label: "Unfreeze",
        chainId: ROBINHOOD,
        tx: "0xbfe3f15a8fdddf4ec4404b543228f0c88e974018ad1242b9ad77d74a36c3709c",
      },
    ],
  },
  {
    version: "v1.3",
    name: "Omnichain Passports",
    stage: "live",
    releasedAt: "2026-11-20",
    summary:
      "Machine Passport status is sent from Robinhood Chain to a read-only mirror on Arbitrum One through LayerZero V2.",
    contracts: [
      {
        name: "PassportBroadcaster",
        chainId: ROBINHOOD,
        deployTx: "0xfb7d1e4fac6658ceec2fe89ae4573c94397439e374853479124a4dba36d323e3",
      },
      {
        name: "PassportMirror",
        chainId: ARBITRUM,
        deployTx: "0x7ead0ad82a1a5ae3707163ca446c284e292381d6729839d5c8ce2c8c58c659d9",
      },
    ],
    proofs: [
      {
        label: "Passport sync sent",
        chainId: ROBINHOOD,
        tx: "0x9bdb14affb65c18782047ef17f0b36e0ec58ed52002006a9019b04e3f464f843",
      },
      {
        label: "LayerZero delivery",
        chainId: ARBITRUM,
        tx: "0xafb59e28f0af08e6575754410e25f93c6af03e5af234f3382571897c93c388f2",
      },
    ],
  },
  {
    version: "v1.2",
    name: "Machine Pay",
    stage: "live",
    releasedAt: "2026-11-20",
    summary: "A USDG payment from one machine account to another, recorded on mainnet.",
    contracts: [],
    proofs: [
      {
        label: "Payment from REF-001 to REF-002",
        chainId: ROBINHOOD,
        tx: "0x6a33bf096e0ccf90d294e28571a3671ccebf879a9decc3203fd61976cad489f9",
      },
    ],
  },
  {
    version: "v1.1",
    name: "Machine Passports",
    stage: "live",
    releasedAt: "2026-11-19",
    summary:
      "A public page for each machine showing its identity, spending rules and history, read from onchain data.",
    contracts: [],
    proofs: [
      {
        label: "REF-001 registration",
        chainId: ROBINHOOD,
        tx: "0xd0256726e3bf77f66a4f2bc2f6887a0c346350f1a5e12f441a31f63696e4f751",
      },
    ],
  },
  {
    version: "v1.0",
    name: "Core",
    stage: "live",
    releasedAt: "2026-11-06",
    summary:
      "Machine identity registry, account factory, prepaid gas paymaster and surplus sweeper on Robinhood Chain.",
    contracts: [
      {
        name: "MachineRegistry",
        chainId: ROBINHOOD,
        deployTx: "0x37c4e6a8eee24d5dbd13f041842340b70a8c67cdc9aa08cf311cda26f2e83379",
      },
      {
        name: "HephAccountFactory",
        chainId: ROBINHOOD,
        deployTx: "0xf9dbbd3e900ddedbc07e307e2bdea13bfb095652d09d07afd4caa841a32663da",
      },
      {
        name: "HephPaymaster",
        chainId: ROBINHOOD,
        deployTx: "0x4346806baeab230036f33aa0b121f46b9b74146ee8f9991be4f9a064d08947e7",
      },
      {
        name: "SurplusSweeper",
        chainId: ROBINHOOD,
        deployTx: "0x7f6ef77099c069bababd4f28abac04fb0e30e06dba3c6c8b8f54bb6132441e86",
      },
    ],
    proofs: [],
  },
];

/** Throws with a clear message when a live release is incomplete, which fails the build. */
export function assertValidReleases(list: readonly Partial<Release>[]): void {
  const seen = new Set<string>();
  for (const release of list) {
    const id = release.version ?? "(missing version)";
    const fail = (reason: string) => {
      throw new Error(`Release ${id}: ${reason}`);
    };
    if (!release.version || !release.name) fail("version and name are required");
    if (seen.has(id)) fail("duplicate version");
    seen.add(id);
    if (!release.releasedAt || !/^\d{4}-\d{2}-\d{2}$/.test(release.releasedAt)) {
      fail("a live release needs releasedAt in YYYY-MM-DD format");
    }
    if (!release.summary) fail("summary is required");
    const transactions = [
      ...(release.contracts ?? []).map((contract) => contract.deployTx),
      ...(release.proofs ?? []).map((proof) => proof.tx),
    ];
    if (transactions.length === 0) fail("at least one proof transaction is required");
    if (transactions.some((tx) => !/^0x[0-9a-f]{64}$/.test(tx))) {
      fail("every transaction hash must be 32 bytes of lowercase hex");
    }
  }
}

assertValidReleases(releases);
