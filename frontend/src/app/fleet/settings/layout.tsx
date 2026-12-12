import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Fleet Settings & Talos Policies · HEPH",
  description:
    "Configure operator session keys, Talos spending policies, auto-sweep thresholds, and Sentinel safety baselines.",
  alternates: {
    canonical: "https://www.hephfleet.tech/fleet/settings",
  },
  openGraph: {
    title: "Fleet Settings & Talos Policies · HEPH",
    description:
      "Configure operator session keys, Talos spending policies, auto-sweep thresholds, and Sentinel safety baselines.",
    url: "https://www.hephfleet.tech/fleet/settings",
    siteName: "HEPH Protocol",
    images: [
      { url: "/brand/heph-logo.png", width: 1254, height: 1254, alt: "HEPH Fleet Settings" },
    ],
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Fleet Settings & Talos Policies · HEPH",
    description:
      "Configure operator session keys, Talos spending policies, auto-sweep thresholds, and Sentinel safety baselines.",
    images: ["/brand/heph-logo.png"],
    creator: "@heph_ai",
  },
};

export default function FleetSettingsLayout({ children }: { children: ReactNode }) {
  return children;
}
