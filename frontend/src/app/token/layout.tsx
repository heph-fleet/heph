import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Official $HEPH Token & Pons V2 · HEPH",
  description:
    "Official $HEPH utility token contract details, live Pons V2 pool telemetry, and burn mechanics on Robinhood Chain.",
  alternates: {
    canonical: "https://www.hephfleet.tech/token",
  },
  openGraph: {
    title: "Official $HEPH Token & Pons V2 · HEPH",
    description:
      "Official $HEPH utility token contract details, live Pons V2 pool telemetry, and burn mechanics on Robinhood Chain.",
    url: "https://www.hephfleet.tech/token",
    siteName: "HEPH Protocol",
    images: [{ url: "/brand/heph-logo.png", width: 1254, height: 1254, alt: "HEPH Token" }],
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Official $HEPH Token & Pons V2 · HEPH",
    description:
      "Official $HEPH utility token contract details, live Pons V2 pool telemetry, and burn mechanics on Robinhood Chain.",
    images: ["/brand/heph-logo.png"],
    creator: "@heph_ai",
  },
};

export default function TokenLayout({ children }: { children: ReactNode }) {
  return children;
}
