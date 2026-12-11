import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { bazaarIsOn } from "@/lib/bazaar";
import { fetchPassport, fetchPassportActivity, shortHex } from "@/lib/passport-server";
import { PassportDetailView } from "@/components/passport/PassportDetailView";

// Live data (freeze/balance): no page cache; see the note in passport-server.ts.
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { id } = await params;
  const result = await fetchPassport(id);
  if (result.status !== "ok") {
    return { title: "Machine Passport · HEPH", robots: { index: false } };
  }
  const p = result.data;
  const name = p.label ?? shortHex(p.machineIdOnchain);
  const canonicalId = p.alias ?? p.machineIdOnchain;
  const description = `Onchain identity, spend policy and freeze status for ${name} on Robinhood Chain.`;
  return {
    title: `${name} · Machine Passport · HEPH`,
    description,
    alternates: { canonical: `https://www.hephfleet.tech/passport/${canonicalId}` },
    openGraph: {
      title: `${name} · Machine Passport · HEPH`,
      description,
      url: `https://www.hephfleet.tech/passport/${canonicalId}`,
      siteName: "HEPH Protocol",
      images: [{ url: "/brand/heph-logo.png", width: 1254, height: 1254, alt: `${name} Passport` }],
      type: "website",
    },
    twitter: {
      card: "summary_large_image",
      title: `${name} · Machine Passport · HEPH`,
      description,
      images: ["/brand/heph-logo.png"],
      creator: "@heph_ai",
    },
  };
}

export default async function PassportDetailPage({ params }: Params) {
  const { id } = await params;
  const result = await fetchPassport(id);

  if (result.status === "not_found") notFound();

  if (result.status === "unavailable") {
    return (
      <main className="view on">
        <div className="wrap page">
          <span className="cap">MACHINE PASSPORT</span>
          <h2>
            Passport <span className="hot">unavailable</span>
          </h2>
          <p className="lead">
            The passport service could not be reached ({result.code}). No data is shown instead of
            guessed data. Try again in a minute.
          </p>
          <Link className="btn" href="/passport">
            Back to passports
          </Link>
        </div>
      </main>
    );
  }

  const p = result.data;
  const activity = await fetchPassportActivity(p.alias ?? p.machineIdOnchain, 20);

  return <PassportDetailView passport={p} activity={activity} bazaar={bazaarIsOn()} />;
}
