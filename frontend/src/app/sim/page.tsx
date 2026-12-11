import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SimView } from "@/components/sim/SimView";

export const metadata: Metadata = {
  title: "Robot Simulator · HEPH",
  description: "Virtual robot. Real transactions. Try to break it.",
  // Not announced yet.
  robots: { index: false, follow: false },
};

export default function SimPage() {
  // Hidden on a public build until it is switched on with SIM_PAGE=true.
  if (process.env.NODE_ENV === "production" && process.env.SIM_PAGE !== "true") notFound();
  return <SimView />;
}
