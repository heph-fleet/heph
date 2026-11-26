import { Metadata } from "next";
import { AdminPartnersView } from "@/components/admin/AdminPartnersView";

export const metadata: Metadata = {
  title: "Testing Partner Campaign Admin · HEPH",
  description: "Internal review dashboard for Testing Partner Campaign submissions.",
  alternates: {
    canonical: "https://www.hephfleet.tech/admin/partners",
  },
};

export default function AdminPartnersPage() {
  return <AdminPartnersView />;
}
