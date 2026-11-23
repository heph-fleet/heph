import type { Metadata } from "next";
import { OmnichainDocsView } from "@/components/docs/OmnichainDocsView";

export const metadata: Metadata = {
  title: "Omnichain Machine Passport · LayerZero V2 Guide · HEPH",
  description:
    "Developer guide for verifying HEPH Machine Passports cross-chain on Arbitrum One and Base via LayerZero V2 messaging.",
  alternates: {
    canonical: "/docs/omnichain",
  },
  openGraph: {
    title: "Omnichain Machine Passport Guide · HEPH",
    description: "Verify physical hardware agent status from Arbitrum and Base without moving funds.",
  },
};

export default function OmnichainDocsPage() {
  return (
    <main className="view on">
      <OmnichainDocsView />
    </main>
  );
}
