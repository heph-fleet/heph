import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { TENSORGRID_EVIDENCE } from "@/lib/tensorgrid-evidence";
import { TensorGridProofView } from "./TensorGridProofView";

export const metadata: Metadata = {
  title: "A robot that buys its own quantum randomness · HEPH",
  description: "Proof page, not published yet.",
  // Not announced.
  robots: { index: false, follow: false },
};

export default function TensorGridProofPage() {
  // Hidden on a public build until it is switched on with TENSORGRID_PAGE=true.
  if (process.env.NODE_ENV === "production" && process.env.TENSORGRID_PAGE !== "true") notFound();
  return <TensorGridProofView evidence={TENSORGRID_EVIDENCE} />;
}
