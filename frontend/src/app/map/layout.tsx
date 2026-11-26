import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "The Forge Radar & Hardware Telemetry · HEPH",
  description:
    "Real-time geospatial radar and interactive network map of autonomous machines operating on Robinhood Chain.",
  alternates: {
    canonical: "https://www.hephfleet.tech/map",
  },
  openGraph: {
    title: "The Forge Radar & Hardware Telemetry · HEPH",
    description:
      "Real-time geospatial radar and interactive network map of autonomous machines operating on Robinhood Chain.",
    url: "https://www.hephfleet.tech/map",
    siteName: "HEPH Protocol",
    images: [{ url: "/brand/heph-logo.png", width: 1254, height: 1254, alt: "HEPH Forge Map" }],
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "The Forge Radar & Hardware Telemetry · HEPH",
    description:
      "Real-time geospatial radar and interactive network map of autonomous machines operating on Robinhood Chain.",
    images: ["/brand/heph-logo.png"],
    creator: "@heph_ai",
  },
};

export default function MapLayout({ children }: { children: ReactNode }) {
  return children;
}
