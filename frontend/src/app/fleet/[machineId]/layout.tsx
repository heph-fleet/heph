import type { Metadata } from "next";
import type { ReactNode } from "react";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ machineId: string }>;
}): Promise<Metadata> {
  const { machineId } = await params;
  const shortId =
    machineId.length > 16 ? `${machineId.slice(0, 10)}…${machineId.slice(-6)}` : machineId;
  return {
    title: `Machine ${shortId} · Fleet Pro · HEPH`,
    description: `Real-time telemetry, session key management, Talos daily caps, and emergency freeze controls for machine ${shortId}.`,
    alternates: {
      canonical: `https://www.hephfleet.tech/fleet/${encodeURIComponent(machineId)}`,
    },
    openGraph: {
      title: `Machine ${shortId} · Fleet Pro · HEPH`,
      description: `Real-time telemetry, session key management, Talos daily caps, and emergency freeze controls for machine ${shortId}.`,
      url: `https://www.hephfleet.tech/fleet/${encodeURIComponent(machineId)}`,
      siteName: "HEPH Protocol",
      images: [
        { url: "/brand/heph-logo.png", width: 1254, height: 1254, alt: `Machine ${shortId}` },
      ],
      type: "website",
    },
    twitter: {
      card: "summary_large_image",
      title: `Machine ${shortId} · Fleet Pro · HEPH`,
      description: `Real-time telemetry, session key management, Talos daily caps, and emergency freeze controls for machine ${shortId}.`,
      images: ["/brand/heph-logo.png"],
      creator: "@heph_ai",
    },
  };
}

export default function MachineDetailLayout({ children }: { children: ReactNode }) {
  return children;
}
