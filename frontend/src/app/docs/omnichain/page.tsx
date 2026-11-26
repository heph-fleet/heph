import type { Metadata } from "next";
import { OmnichainDocsView } from "@/components/docs/OmnichainDocsView";

export const metadata: Metadata = {
  title: "Omnichain Machine Passport · LayerZero V2 Guide · HEPH",
  description:
    "Developer guide for verifying HEPH Machine Passports cross-chain on Arbitrum One and Base via LayerZero V2 messaging.",
  alternates: {
    canonical: "https://www.hephfleet.tech/docs/omnichain",
  },
  openGraph: {
    title: "Omnichain Machine Passport Guide · HEPH",
    description: "Verify physical hardware agent status from Arbitrum and Base without moving funds.",
    url: "https://www.hephfleet.tech/docs/omnichain",
    siteName: "HEPH Protocol",
    images: [{ url: "/brand/heph-logo.png", width: 1254, height: 1254, alt: "HEPH Omnichain" }],
    type: "article",
  },
  twitter: {
    card: "summary_large_image",
    title: "Omnichain Machine Passport Guide · HEPH",
    description: "Verify physical hardware agent status from Arbitrum and Base without moving funds.",
    images: ["/brand/heph-logo.png"],
    creator: "@heph_ai",
  },
};

export default function OmnichainDocsPage() {
  return (
    <main className="view on">
      <OmnichainDocsView />
    </main>
  );
}
