import type { Metadata } from "next";
import { QuickstartView } from "@/components/docs/QuickstartView";

export const metadata: Metadata = {
  title: "Register your first machine in 5 minutes · HEPH Quickstart",
  description:
    "A 5-minute quickstart guide for beginners to register a machine identity, configure Talos spending limits, and claim a Machine Passport on Robinhood Chain Mainnet.",
  alternates: {
    canonical: "/docs/quickstart",
  },
  openGraph: {
    title: "Register your first machine in 5 minutes · HEPH",
    description: "Beginner guide to on-chain machine finance, hardware attestation, and Machine Passports.",
  },
};

export default function QuickstartPage() {
  return (
    <main className="view on">
      <QuickstartView />
    </main>
  );
}
