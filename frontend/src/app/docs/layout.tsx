import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Protocol Documentation & Architecture · HEPH Docs",
  description:
    "Developer guides, contract specifications, EIP-712 session key architecture, and hardware SDK references.",
  alternates: {
    canonical: "https://www.hephfleet.tech/docs",
  },
  openGraph: {
    title: "Protocol Documentation & Architecture · HEPH Docs",
    description:
      "Developer guides, contract specifications, EIP-712 session key architecture, and hardware SDK references.",
    url: "https://www.hephfleet.tech/docs",
    siteName: "HEPH Protocol",
    images: [{ url: "/brand/heph-logo.png", width: 1254, height: 1254, alt: "HEPH Documentation" }],
    type: "article",
  },
  twitter: {
    card: "summary_large_image",
    title: "Protocol Documentation & Architecture · HEPH Docs",
    description:
      "Developer guides, contract specifications, EIP-712 session key architecture, and hardware SDK references.",
    images: ["/brand/heph-logo.png"],
    creator: "@heph_ai",
  },
};

export default function DocsLayout({ children }: { children: ReactNode }) {
  return children;
}
