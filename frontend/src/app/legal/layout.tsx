import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Legal Disclosures & Risk Disclaimers · HEPH",
  description:
    "Regulatory compliance disclosures, autonomous machine operational risks, and smart contract security notices.",
  alternates: {
    canonical: "https://www.hephfleet.tech/legal",
  },
  openGraph: {
    title: "Legal Disclosures & Risk Disclaimers · HEPH",
    description:
      "Regulatory compliance disclosures, autonomous machine operational risks, and smart contract security notices.",
    url: "https://www.hephfleet.tech/legal",
    siteName: "HEPH Protocol",
    images: [{ url: "/brand/heph-logo.png", width: 1254, height: 1254, alt: "HEPH Legal" }],
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Legal Disclosures & Risk Disclaimers · HEPH",
    description:
      "Regulatory compliance disclosures, autonomous machine operational risks, and smart contract security notices.",
    images: ["/brand/heph-logo.png"],
    creator: "@heph_ai",
  },
};

export default function LegalLayout({ children }: { children: ReactNode }) {
  return children;
}
