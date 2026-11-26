import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Hardware Pilot Fleet & EV Charging · HEPH",
  description:
    "Autonomous machine pilots, commercial EV chargers, delivery rovers, and real-world hardware integrations powered by HEPH.",
  alternates: {
    canonical: "https://www.hephfleet.tech/pilot",
  },
  openGraph: {
    title: "Hardware Pilot Fleet & EV Charging · HEPH",
    description:
      "Autonomous machine pilots, commercial EV chargers, delivery rovers, and real-world hardware integrations powered by HEPH.",
    url: "https://www.hephfleet.tech/pilot",
    siteName: "HEPH Protocol",
    images: [{ url: "/brand/heph-logo.png", width: 1254, height: 1254, alt: "HEPH Pilot" }],
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Hardware Pilot Fleet & EV Charging · HEPH",
    description:
      "Autonomous machine pilots, commercial EV chargers, delivery rovers, and real-world hardware integrations powered by HEPH.",
    images: ["/brand/heph-logo.png"],
    creator: "@heph_ai",
  },
};

export default function PilotLayout({ children }: { children: ReactNode }) {
  return children;
}
