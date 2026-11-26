import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Autonomous EV Charger Simulation · HEPH Demo",
  description:
    "Interactive machine-to-machine payment demonstration: autonomous EV charger billing via EIP-4337 Paymaster in USDG.",
  alternates: {
    canonical: "https://www.hephfleet.tech/demo/charger",
  },
  openGraph: {
    title: "Autonomous EV Charger Simulation · HEPH Demo",
    description:
      "Interactive machine-to-machine payment demonstration: autonomous EV charger billing via EIP-4337 Paymaster in USDG.",
    url: "https://www.hephfleet.tech/demo/charger",
    siteName: "HEPH Protocol",
    images: [{ url: "/brand/heph-logo.png", width: 1254, height: 1254, alt: "HEPH Demo" }],
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Autonomous EV Charger Simulation · HEPH Demo",
    description:
      "Interactive machine-to-machine payment demonstration: autonomous EV charger billing via EIP-4337 Paymaster in USDG.",
    images: ["/brand/heph-logo.png"],
    creator: "@heph_ai",
  },
};

export default function DemoChargerLayout({ children }: { children: ReactNode }) {
  return children;
}
