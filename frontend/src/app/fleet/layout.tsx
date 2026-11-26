import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Fleet Pro Dashboard · HEPH",
  description:
    "Enterprise machine operator dashboard, real-time fleet telemetry, Talos spending limits, and emergency kill switches on Robinhood Chain.",
  alternates: {
    canonical: "https://www.hephfleet.tech/fleet",
  },
  openGraph: {
    title: "Fleet Pro Dashboard · HEPH",
    description:
      "Enterprise machine operator dashboard, real-time fleet telemetry, Talos spending limits, and emergency kill switches on Robinhood Chain.",
    url: "https://www.hephfleet.tech/fleet",
    siteName: "HEPH Protocol",
    images: [{ url: "/brand/heph-logo.png", width: 1254, height: 1254, alt: "HEPH Fleet Pro" }],
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Fleet Pro Dashboard · HEPH",
    description:
      "Enterprise machine operator dashboard, real-time fleet telemetry, Talos spending limits, and emergency kill switches on Robinhood Chain.",
    images: ["/brand/heph-logo.png"],
    creator: "@heph_ai",
  },
};

export default function FleetLayout({ children }: { children: ReactNode }) {
  return children;
}
