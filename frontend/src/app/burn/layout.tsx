import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "BurnVault Telemetry · Protocol Fee Burning · HEPH",
  description:
    "Verifiable buyback and burn telemetry on Robinhood Chain. Protocol fees and creator royalties are permanently incinerated via BurnVault.",
  alternates: {
    canonical: "https://www.hephfleet.tech/burn",
  },
  openGraph: {
    title: "BurnVault Telemetry · Protocol Fee Burning · HEPH",
    description:
      "Verifiable buyback and burn telemetry on Robinhood Chain. Protocol fees and creator royalties are permanently incinerated via BurnVault.",
    url: "https://www.hephfleet.tech/burn",
    siteName: "HEPH Protocol",
    images: [{ url: "/brand/heph-logo.png", width: 1254, height: 1254, alt: "HEPH BurnVault" }],
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "BurnVault Telemetry · Protocol Fee Burning · HEPH",
    description:
      "Verifiable buyback and burn telemetry on Robinhood Chain. Protocol fees and creator royalties are permanently incinerated via BurnVault.",
    images: ["/brand/heph-logo.png"],
    creator: "@heph_ai",
  },
};

export default function BurnLayout({ children }: { children: ReactNode }) {
  return children;
}
