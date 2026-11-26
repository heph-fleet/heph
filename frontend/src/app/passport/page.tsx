import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  fetchPassportList,
  formatUsdg,
  formatUtc,
  isValidPassportId,
  shortHex,
  type PassportData,
} from "@/lib/passport-server";

// Live data (freeze/balance): no page cache; see the note in passport-server.ts.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Machine Passports · HEPH",
  description:
    "Public onchain identity, spend policy and freeze status for machines on Robinhood Chain.",
  alternates: { canonical: "https://www.hephfleet.tech/passport" },
  openGraph: {
    title: "Machine Passports · HEPH",
    description:
      "Public onchain identity, spend policy and freeze status for machines on Robinhood Chain.",
    url: "https://www.hephfleet.tech/passport",
    siteName: "HEPH Protocol",
    images: [{ url: "/brand/heph-logo.png", width: 1254, height: 1254, alt: "HEPH Passports" }],
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Machine Passports · HEPH",
    description:
      "Public onchain identity, spend policy and freeze status for machines on Robinhood Chain.",
    images: ["/brand/heph-logo.png"],
    creator: "@heph_ai",
  },
};

type Props = { searchParams: Promise<{ id?: string | string[] }> };

function Card({ p }: { p: PassportData }) {
  const frozen = p.status.machineFrozen || p.status.fleetFrozen;
  const href = `/passport/${p.alias ?? p.machineIdOnchain}`;
  return (
    <Link href={href} className="panel" style={{ textDecoration: "none", color: "inherit" }}>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        {p.isReference && <span className="badge warn">Reference Device</span>}
        {p.isCommunity && (
          <span
            className="badge"
            style={{
              borderColor: "var(--hot)",
              color: "var(--hot)",
              background: "rgba(255, 90, 31, 0.1)",
              fontWeight: 700,
            }}
          >
            Community Machine
          </span>
        )}
        <span className={frozen ? "badge bad" : "badge ok"}>{frozen ? "Frozen" : "Active"}</span>
        <span className="badge">{p.tier}</span>
      </div>
      <strong style={{ display: "block", margin: "10px 0 6px" }}>
        {p.label ?? shortHex(p.machineIdOnchain)}
      </strong>
      <div className="kv">
        <span>Daily cap</span>
        <span>{formatUsdg(p.policy.dailyCapUsdg)}</span>
      </div>
      <div className="kv">
        <span>Key</span>
        <span>{p.keyType === "hardware-attested" ? "Hardware key" : "Software key"}</span>
      </div>
      {p.registeredAt?.timestamp > 0 && (
        <div className="kv">
          <span>Registered</span>
          <span>{formatUtc(p.registeredAt.timestamp)}</span>
        </div>
      )}
    </Link>
  );
}

function ApplyCard() {
  return (
    <Link
      href="/fleet"
      className="panel"
      style={{
        textDecoration: "none",
        color: "inherit",
        borderStyle: "dashed",
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        minHeight: "160px",
      }}
    >
      <span className="badge" style={{ alignSelf: "flex-start" }}>
        Pilot Program
      </span>
      <strong style={{ margin: "10px 0 6px" }}>Register your fleet</strong>
      <p className="cap" style={{ margin: 0 }}>
        Register your fleet → Apply for pilot with autonomous spend policy.
      </p>
    </Link>
  );
}

export default async function PassportIndexPage({ searchParams }: Props) {
  const { id: rawId } = await searchParams;
  const id = (Array.isArray(rawId) ? rawId[0] : rawId)?.trim();

  // Legacy `/passport?id=...` links and the search form point to the canonical detail page.
  if (id && isValidPassportId(id)) redirect(`/passport/${id}`);

  const list = await fetchPassportList();
  const referenceCount = list.status === "ok" ? list.data.filter((p) => p.isReference).length : 0;
  const communityCount = list.status === "ok" ? list.data.filter((p) => p.isCommunity).length : 0;

  return (
    <main className="view on">
      <div className="wrap page">
        <span className="cap">MACHINE PASSPORT</span>
        <h2>
          Every machine gets <span className="hot">papers.</span>
        </h2>
        <p className="lead">Public onchain identity for every machine on HEPH. No wallet needed.</p>

        {list.status === "ok" && (
          <div
            style={{
              display: "flex",
              gap: 16,
              alignItems: "center",
              margin: "-4px 0 16px",
              fontSize: "12px",
              fontFamily: "var(--m)",
              color: "var(--dim)",
            }}
          >
            <span>
              <strong style={{ color: "var(--ink)" }}>{referenceCount}</strong> reference
            </span>
            <span>·</span>
            <span>
              <strong style={{ color: "var(--hot)" }}>{communityCount}</strong> community
            </span>
          </div>
        )}

        <form action="/passport" method="get" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <input
            name="id"
            aria-label="Machine ID, smart account, or alias"
            placeholder="Machine ID (0x…) or smart account (0x…) or alias"
            defaultValue={id ?? ""}
            style={{ flex: "1 1 320px", minWidth: 0 }}
          />
          <button className="btn" type="submit">
            Open passport
          </button>
        </form>
        {id && !isValidPassportId(id) && (
          <p className="cap bad" role="alert">
            That is not a valid machine ID (0x + 64 hex), smart account (0x + 40 hex), or alias.
          </p>
        )}

        <div style={{ marginTop: 24 }}>
          {list.status === "unavailable" ? (
            <div className="panel" role="status">
              <strong>Passport list unavailable</strong>
              <span>
                The passport service could not be reached ({list.code}). Nothing is shown instead of
                guessed data.
              </span>
            </div>
          ) : (
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
                gap: 16,
              }}
            >
              {list.data.length === 0 && (
                <div
                  className="panel"
                  role="status"
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    justifyContent: "center",
                    minHeight: "160px",
                  }}
                >
                  <span className="badge" style={{ alignSelf: "flex-start", marginBottom: "8px" }}>
                    INDEX STATUS
                  </span>
                  <strong style={{ margin: "0 0 6px", color: "var(--ink)" }}>
                    No machines registered yet
                  </strong>
                  <p className="cap" style={{ margin: 0, color: "var(--mut)" }}>
                    No machines have been indexed onchain yet. Once registered, machines will appear
                    here.
                  </p>
                </div>
              )}
              {list.data.map((p) => (
                <Card key={p.machineIdOnchain} p={p} />
              ))}
              <ApplyCard />
            </div>
          )}
        </div>

        <p className="cap" style={{ marginTop: 16 }}>
          HEPH contracts have not been externally audited.
        </p>
      </div>
    </main>
  );
}
