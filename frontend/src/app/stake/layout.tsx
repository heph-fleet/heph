import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Stake $HEPH · Sentinel & Fleet Staking · HEPH",
  description:
    "Stake $HEPH to operate fleet nodes, run Sentinel verifiers, and participate in protocol security yields on Robinhood Chain.",
  alternates: {
    canonical: "https://www.hephfleet.tech/stake",
  },
  openGraph: {
    title: "Stake $HEPH · Sentinel & Fleet Staking · HEPH",
    description:
      "Stake $HEPH to operate fleet nodes, run Sentinel verifiers, and participate in protocol security yields on Robinhood Chain.",
    url: "https://www.hephfleet.tech/stake",
    siteName: "HEPH Protocol",
    images: [{ url: "/brand/heph-logo.png", width: 1254, height: 1254, alt: "HEPH Staking" }],
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Stake $HEPH · Sentinel & Fleet Staking · HEPH",
    description:
      "Stake $HEPH to operate fleet nodes, run Sentinel verifiers, and participate in protocol security yields on Robinhood Chain.",
    images: ["/brand/heph-logo.png"],
    creator: "@heph_ai",
  },
};

export default function StakeLayout({ children }: { children: ReactNode }) {
  return children;
}
