import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { ThemeProvider } from "@/providers/ThemeContext";
import { Web3Provider } from "@/providers/Web3Provider";
import { Navbar } from "@/components/Navbar";
import { bazaarIsOn } from "@/lib/bazaar";
import { statsIsOn } from "@/lib/stats";
import { Footer } from "@/components/Footer";
import { GrainOverlay } from "@/components/ambient/GrainOverlay";
import { MoltenScene } from "@/components/ambient/MoltenScene";
import { RadarScanlineGrid } from "@/components/ambient/RadarScanlineGrid";
import { AmbientSwarmFleet } from "@/components/ambient/AmbientSwarmFleet";
import { SWARM_BOOT_SCRIPT } from "@/lib/swarm";
import "@rainbow-me/rainbowkit/styles.css";
import "@/index.css";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export const metadata: Metadata = {
  metadataBase: new URL("https://www.hephfleet.tech"),
  title: "HEPH · Money for Physical AI",
  description:
    "Wallets for robots, drones, and EV chargers on Robinhood Chain. Machines earn and pay on their own, with limits they can't break.",
  alternates: {
    canonical: "https://www.hephfleet.tech",
    types: { "application/rss+xml": "/changelog/rss.xml" },
  },
  openGraph: {
    title: "HEPH · Money for Physical AI",
    description:
      "Wallets for robots, drones, and EV chargers on Robinhood Chain. Machines earn and pay on their own, with limits they can't break.",
    url: "https://www.hephfleet.tech",
    siteName: "HEPH Protocol",
    images: [
      {
        url: "/brand/heph-logo.png",
        width: 1254,
        height: 1254,
        alt: "HEPH - Money for Physical AI",
      },
    ],
    locale: "en_US",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "HEPH · Money for Physical AI",
    description:
      "Wallets for robots, drones, and EV chargers on Robinhood Chain. Machines earn and pay on their own, with limits they can't break.",
    images: ["/brand/heph-logo.png"],
    creator: "@heph_ai",
  },
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "any" },
      { url: "/brand/heph-mark.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" data-theme="light" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Big+Shoulders+Display:wght@700;900&family=Geist:wght@400;500;600&family=Geist+Mono:wght@400;500;700&display=swap"
          rel="stylesheet"
        />
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var v=["dark","light","brass","ash","maiden","sage","slag","ledger","volt","aurum","abyss","ichor","hazard","receipt","phosphor","pcb","chart","verdigris","velvet","mission","drafting","copper","ticker","switchboard","hologram","marble","cleanroom","flir","quench","corten","lemnia"];var t=localStorage.getItem("heph-theme")||"light";if(v.indexOf(t)<0)t="light";document.documentElement.setAttribute("data-theme",t);document.documentElement.style.colorScheme=(["dark","abyss","ichor","phosphor","pcb","verdigris","velvet","mission","switchboard","hologram","flir","quench"].indexOf(t)>=0?"dark":"light");}catch(e){}})();`,
          }}
        />
        <script dangerouslySetInnerHTML={{ __html: SWARM_BOOT_SCRIPT }} />
      </head>
      <body>
        <noscript>
          <p style={{ padding: "24px", fontFamily: "monospace", color: "var(--ink)" }}>
            HEPH needs JavaScript for its dynamic sections. Core facts: identity, a capped wallet
            and a private Uniswap v4 pool for machines on Robinhood Chain.
          </p>
        </noscript>

        {/* Global Ambient Layers */}
        <MoltenScene />
        <GrainOverlay />
        <RadarScanlineGrid />
        <AmbientSwarmFleet />

        <ThemeProvider>
          <Web3Provider>
            <Navbar bazaar={bazaarIsOn()} stats={statsIsOn()} />
            {children}
            <Footer stats={statsIsOn()} />
          </Web3Provider>
        </ThemeProvider>
      </body>
    </html>
  );
}
