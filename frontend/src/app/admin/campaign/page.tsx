import type { Metadata } from "next";
import { AdminCampaignView } from "@/components/admin/AdminCampaignView";

export const metadata: Metadata = {
  title: "Admin Submissions Review · HEPH Campaign",
  description: "Internal operator review dashboard for Machine Passport Campaign submissions.",
  alternates: {
    canonical: "https://www.hephfleet.tech/admin/campaign",
  },
  robots: {
    index: false,
    follow: false,
  },
};

export default function AdminCampaignPage() {
  return (
    <main className="view on">
      <AdminCampaignView />
    </main>
  );
}
