import type { Metadata } from "next";
import { QuickstartView } from "@/components/docs/QuickstartView";

export const metadata: Metadata = {
  title: "Register your first machine in 5 minutes · HEPH Quickstart",
  description:
    "A 5-minute quickstart guide for beginners to register a machine identity, configure Talos spending limits, and claim a Machine Passport on Robinhood Chain Mainnet.",
  alternates: {
    canonical: "https://www.hephfleet.tech/docs/quickstart",
  },
  openGraph: {
    title: "Register your first machine in 5 minutes · HEPH",
    description: "Beginner guide to on-chain machine finance, hardware attestation, and Machine Passports.",
    url: "https://www.hephfleet.tech/docs/quickstart",
    siteName: "HEPH Protocol",
    images: [{ url: "/brand/heph-logo.png", width: 1254, height: 1254, alt: "HEPH Quickstart" }],
    type: "article",
  },
  twitter: {
    card: "summary_large_image",
    title: "Register your first machine in 5 minutes · HEPH",
    description: "Beginner guide to on-chain machine finance, hardware attestation, and Machine Passports.",
    images: ["/brand/heph-logo.png"],
    creator: "@heph_ai",
  },
};

export default function QuickstartPage() {
  return (
    <main className="view on">
      <QuickstartView />
    </main>
  );
}
