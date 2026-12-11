import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { OFFROUTER_EVIDENCE } from "@/lib/offrouter-evidence";
import { OffRouterProofView } from "./OffRouterProofView";

export const metadata: Metadata = {
  title: "A robot that buys private AI · HEPH",
  description: "Proof page, not published yet.",
  // Not announced.
  robots: { index: false, follow: false },
};

export default function OffRouterProofPage() {
  // Hidden on a public build until it is switched on with OFFROUTER_PAGE=true.
  if (process.env.NODE_ENV === "production" && process.env.OFFROUTER_PAGE !== "true") notFound();
  return <OffRouterProofView evidence={OFFROUTER_EVIDENCE} />;
}
