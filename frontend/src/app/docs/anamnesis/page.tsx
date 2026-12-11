import type { Metadata } from "next";
import Link from "next/link";
import { ANAMNESIS_EVENT_TYPE } from "@heph/anamnesis";
import { getActiveChain } from "@heph/shared/chains";

export const metadata: Metadata = {
  title: "Anamnesis Specification & Verifier Guide · HEPH Docs",
  description:
    "Technical documentation for HEPH Anamnesis: append-only per-machine hash chains, 2-tier Merkle epoch anchoring on Robinhood Chain, REST API, and @heph/anamnesis CLI.",
  alternates: {
    canonical: "https://www.hephfleet.tech/docs/anamnesis",
  },
  openGraph: {
    title: "Anamnesis Specification & Verifier Guide · HEPH Docs",
    description:
      "Technical documentation for HEPH Anamnesis: append-only per-machine hash chains, 2-tier Merkle epoch anchoring on Robinhood Chain, REST API, and @heph/anamnesis CLI.",
    url: "https://www.hephfleet.tech/docs/anamnesis",
    siteName: "HEPH Protocol",
    images: [
      {
        url: "/brand/heph-logo.png",
        width: 1254,
        height: 1254,
        alt: "HEPH Anamnesis Docs",
      },
    ],
    locale: "en_US",
    type: "article",
  },
  twitter: {
    card: "summary_large_image",
    title: "Anamnesis Specification & Verifier Guide · HEPH Docs",
    description:
      "Technical documentation for HEPH Anamnesis: append-only per-machine hash chains, 2-tier Merkle epoch anchoring on Robinhood Chain, REST API, and @heph/anamnesis CLI.",
    images: ["/brand/heph-logo.png"],
    creator: "@heph_ai",
  },
};

export default function AnamnesisDocsPage() {
  const activeChain = getActiveChain();
  const eventTypes = Object.entries(ANAMNESIS_EVENT_TYPE);

  return (
    <main className="view on">
      <div
        className="wrap page doc"
        style={{ display: "flex", flexDirection: "column", gap: "20px" }}
      >
        <div>
          <Link
            href="/docs"
            className="btn ghost"
            style={{ fontSize: "11px", padding: "5px 10px" }}
          >
            ← BACK TO DOCS
          </Link>
        </div>

        <section className="card" style={{ borderLeft: "3px solid var(--hot)" }}>
          <div className="cap" style={{ color: "var(--hot)", fontWeight: 800 }}>
            SPECIFICATION · ANAMNESIS MEMORY LAYER
          </div>
          <h1 style={{ margin: "6px 0 10px", fontSize: "30px" }}>
            Anamnesis: The Verifiable Memory Layer for Physical AI
          </h1>
          <p style={{ margin: 0, color: "var(--mut)", lineHeight: 1.65 }}>
            Anamnesis records what autonomous machines actually did in a strictly ordered,
            hash-chained ledger. Every epoch&apos;s root is anchored to <code>AnamnesisAnchor</code>{" "}
            on {activeChain.name} (Chain ID {activeChain.id}) so any third party can verify
            inclusion and chain continuity without trusting HEPH&apos;s operator database alone.
          </p>
        </section>

        {/* 1. Record Format */}
        <section className="card">
          <h2 style={{ marginTop: 0 }}>1. Canonical Record Format &amp; Hash Chain</h2>
          <p style={{ color: "var(--mut)", fontSize: "13px", lineHeight: 1.65 }}>
            Each record belongs to a single machine <code>bytes32</code> ID and increments{" "}
            <code>seq</code> contiguously from <code>1</code>. Payloads are canonicalized using RFC
            8785 deterministic JSON and salted with a private 32-byte per-record salt before
            hashing.
          </p>
          <pre
            style={{
              background: "var(--bg-panel)",
              border: "1px solid var(--ln)",
              padding: "14px",
              overflowX: "auto",
              fontFamily: "var(--m)",
              fontSize: "12px",
              lineHeight: 1.6,
            }}
          >{`payloadHash = keccak256(salt || canonicalJsonBytes)
sourceRef   = on-chain: keccak256(abi.encode(chainId, txHash, logIndex))
              off-chain: keccak256(utf8(requestId))
recordHash  = keccak256(abi.encode(version, machineId, seq, prevHash, timestamp, type, evidence, sourceRef, payloadHash))`}</pre>
          <p style={{ color: "var(--dim)", fontSize: "12px", marginBottom: 0 }}>
            Because <code>seq = 1</code> binds <code>prevHash = 0x00...00</code> and every
            subsequent record binds the previous <code>recordHash</code>, deleting or reordering any
            historical record invalidates all following hashes and Merkle roots.
          </p>
        </section>

        {/* 2. Event Taxonomy & Evidence Tiers */}
        <section className="card">
          <h2 style={{ marginTop: 0 }}>2. Event Taxonomy &amp; Evidence Levels</h2>
          <p style={{ color: "var(--mut)", fontSize: "13px", lineHeight: 1.65 }}>
            Event types 1–10 carry <code>evidence = enforced</code> (derived from indexed smart
            contract logs on Robinhood Chain or enforced backend/Sentinel policy evaluations). HEPH
            v1.7 Histor adds witness events: <code>FIRMWARE_REPORTED</code> and{" "}
            <code>HEALTH_REPORT</code> are <code>attested</code> (signed by the machine&apos;s own
            software witness key; HEPH checks signature, order and time, not the content), while key
            registrations and rejections are <code>enforced</code>. <code>reported</code> is
            reserved.
          </p>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
              gap: "8px",
              fontFamily: "var(--m)",
              fontSize: "12px",
            }}
          >
            {eventTypes.map(([name, code]) => (
              <div
                key={name}
                style={{
                  background: "var(--bg-panel)",
                  border: "1px solid var(--ln)",
                  padding: "8px 10px",
                  display: "flex",
                  justifyContent: "space-between",
                }}
              >
                <span style={{ color: "var(--ink)", fontWeight: 700 }}>{name}</span>
                <span style={{ color: "var(--hot)" }}>#{code}</span>
              </div>
            ))}
          </div>
        </section>

        {/* 3. Two-Tier Merkle & Urgent Anchoring */}
        <section className="card">
          <h2 style={{ marginTop: 0 }}>3. Two-Tier Merkle Tree &amp; Urgent Freeze Anchoring</h2>
          <ul
            style={{ color: "var(--mut)", fontSize: "13px", lineHeight: 1.75, paddingLeft: "18px" }}
          >
            <li>
              <strong>Per-Machine Tier:</strong> Leaves in an epoch for machine <code>m</code> are{" "}
              <code>recordHash</code> values folded with OpenZeppelin-compatible sorted-pair{" "}
              <code>keccak256</code> into <code>machineRoot</code>.
            </li>
            <li>
              <strong>Global Epoch Tier:</strong> Each machine contributes one leaf{" "}
              <code>
                keccak256(abi.encode(machineId, fromSeq, toSeq, machineRoot, lastRecordHash))
              </code>{" "}
              folded into the global <code>epochRoot</code>.
            </li>
            <li>
              <strong>Regular Cadence:</strong> Sealed hourly (or upon reaching 1,000 unanchored
              records).
            </li>
            <li>
              <strong>Urgent SLA (&le; 60s):</strong> Any <code>FROZEN</code>,{" "}
              <code>POLICY_UPDATED</code>, or freeze-mode <code>SENTINEL_TRIGGER</code> event
              triggers an immediate epoch seal so critical safety events are committed on-chain
              within 60 seconds.
            </li>
          </ul>
        </section>

        {/* 4. Finality Ladder & Crypto-Shredding */}
        <section className="card">
          <h2 style={{ marginTop: 0 }}>4. Honest Finality Progression &amp; Crypto-Shredding</h2>
          <p style={{ color: "var(--mut)", fontSize: "13px", lineHeight: 1.65 }}>
            Every record tracks honest finality across four stages: <code>Recorded</code> &rarr;{" "}
            <code>Anchored</code> &rarr; <code>Posted to Ethereum</code> &rarr; <code>Final</code>.
            Under GDPR Article 17 / operator erasure, deleting a record&apos;s secret salt destroys
            the payload preimage and appends a <code>CORRECTION</code> record without breaking
            surrounding hash-chain or Merkle proofs.
          </p>
        </section>

        {/* 5. Open-Source Verifier & API */}
        <section className="card">
          <h2 style={{ marginTop: 0 }}>5. Open-Source Verifier CLI &amp; REST API</h2>
          <pre
            style={{
              background: "var(--bg-panel)",
              border: "1px solid var(--ln)",
              padding: "14px",
              overflowX: "auto",
              fontFamily: "var(--m)",
              fontSize: "12px",
              lineHeight: 1.6,
            }}
          >{`# Verify live from API + Robinhood Chain RPC
npx @heph/anamnesis verify --machine HEPH-REF-001 --api https://api.hephfleet.tech

# Verify offline from exported JSONL + saved roots
npx @heph/anamnesis verify --file heph-ref-001.jsonl --offline-roots roots.json

# REST endpoints
GET  /v1/memory/stats
GET  /v1/memory/roots
GET  /v1/memory/epochs/:epoch
GET  /v1/memory/:machineId?cursor=&limit=&type=
GET  /v1/memory/:machineId/:seq/proof
GET  /v1/memory/:machineId/export      # SIWE auth (raw payload + salts as JSONL)`}</pre>
          <div style={{ display: "flex", gap: "10px", marginTop: "12px", flexWrap: "wrap" }}>
            <Link href="/anamnesis" className="btn">
              OPEN INTERACTIVE VERIFIER →
            </Link>
            <Link href="/passport" className="btn ghost">
              VIEW MACHINE PASSPORTS ↗
            </Link>
          </div>
        </section>

        {/* 6. Disclaimers */}
        <section
          className="panel"
          style={{ fontSize: "12px", color: "var(--mut)", lineHeight: 1.65 }}
        >
          <strong>Disclosures:</strong> Robinhood Chain is a rollup at Stage 0; see L2BEAT for its
          trust assumptions. Designed to support machine logging requirements. Not legal advice.
        </section>
      </div>
    </main>
  );
}
