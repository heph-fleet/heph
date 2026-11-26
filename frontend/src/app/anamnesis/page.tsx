import type { Metadata } from "next";
import { AnamnesisPortalView } from "@/components/anamnesis/AnamnesisPortalView";

export const metadata: Metadata = {
  title: "Anamnesis Memory Layer · HEPH",
  description:
    "Tamper-evident hash-chained action history and on-chain Merkle epoch proofs for autonomous physical machines on Robinhood Chain.",
  alternates: {
    canonical: "https://www.hephfleet.tech/anamnesis",
  },
  openGraph: {
    title: "Anamnesis Memory Layer · HEPH",
    description:
      "Tamper-evident hash-chained action history and on-chain Merkle epoch proofs for autonomous physical machines on Robinhood Chain.",
    url: "https://www.hephfleet.tech/anamnesis",
    siteName: "HEPH Protocol",
    images: [
      {
        url: "/brand/heph-logo.png",
        width: 1254,
        height: 1254,
        alt: "HEPH Anamnesis",
      },
    ],
    locale: "en_US",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Anamnesis Memory Layer · HEPH",
    description:
      "Tamper-evident hash-chained action history and on-chain Merkle epoch proofs for autonomous physical machines on Robinhood Chain.",
    images: ["/brand/heph-logo.png"],
    creator: "@heph_ai",
  },
};

export default function AnamnesisPage() {
  return <AnamnesisPortalView />;
}

