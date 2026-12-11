import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { TexelProofView } from "./TexelProofView";
import { fetchPassportActivity } from "@/lib/passport-server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "HEPH",
  robots: { index: false, follow: false },
};

export default async function TexelIntegrationPage() {
  // Hidden on a public build until it is switched on with TEXEL_PAGE=true.
  if (process.env.NODE_ENV === "production" && process.env.TEXEL_PAGE !== "true") notFound();
  const activity = await fetchPassportActivity("heph-ref-001", 50).catch(() => []);
  return <TexelProofView initialActivity={activity} />;
}
