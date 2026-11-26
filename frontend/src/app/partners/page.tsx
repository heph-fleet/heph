import { Metadata } from "next";
import { PartnersView } from "@/components/partners/PartnersView";

export const metadata: Metadata = {
  title: "Testing Partner Campaign · HEPH",
  description:
    "Give your machine a passport, a capped wallet and a kill switch. Get paid in USDG to prove it works. 1,000 USDG testing pool.",
  alternates: {
    canonical: "https://www.hephfleet.tech/partners",
  },
  openGraph: {
    title: "HEPH Testing Partner Campaign: 1,000 USDG Reward Pool",
    description:
      "Join the testing cohort for autonomous robots, drones, EV chargers, and simulators on Robinhood Chain Mainnet.",
    url: "https://www.hephfleet.tech/partners",
    siteName: "HEPH Fleet",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "HEPH Testing Partner Campaign: 1,000 USDG Reward Pool",
    description:
      "Give your machine a passport, a capped wallet and a kill switch. Get paid in USDG to prove it works.",
  },
};

export default function PartnersPage() {
  return <PartnersView />;
}
