import type { Metadata } from "next";
import { CampaignView, type CampaignStatusData } from "@/components/campaign/CampaignView";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Light the forge · HEPH Machine Passport Campaign",
  description: "Register your machine on HEPH and earn up to $100 USDG. Closes Nov 25, 23:59 UTC.",
  alternates: { canonical: "https://www.hephfleet.tech/campaign" },
  openGraph: {
    title: "Light the forge · HEPH Machine Passport Campaign",
    description:
      "Register your machine on HEPH and earn up to $100 USDG. Closes Nov 25, 23:59 UTC.",
    type: "website",
    url: "https://www.hephfleet.tech/campaign",
  },
  twitter: {
    card: "summary_large_image",
    title: "Light the forge · HEPH Machine Passport Campaign",
    description:
      "Register your machine on HEPH and earn up to $100 USDG. Closes Nov 25, 23:59 UTC.",
  },
};

const API_URL = process.env.API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";

export default async function CampaignPage() {
  let initialStatus: CampaignStatusData | null = null;

  try {
    const res = await fetch(`${API_URL}/v1/campaign/status`, { cache: "no-store" });
    if (res.ok) {
      const json = await res.json();
      if (json.ok && json.data) {
        initialStatus = json.data;
      }
    }
  } catch {
    // In SSR or when backend is starting, client will poll
  }

  return <CampaignView initialStatus={initialStatus} />;
}
