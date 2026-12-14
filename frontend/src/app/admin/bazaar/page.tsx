import { Metadata } from "next";
import { AdminBazaarView } from "@/components/admin/AdminBazaarView";

export const metadata: Metadata = {
  title: "Bazaar Applications Admin · HEPH",
  description: "Internal review dashboard for Bazaar vendor applications.",
  alternates: {
    canonical: "https://www.hephfleet.tech/admin/bazaar",
  },
  robots: { index: false, follow: false },
};

export default function AdminBazaarPage() {
  return (
    <main className="view on">
      <AdminBazaarView />
    </main>
  );
}
