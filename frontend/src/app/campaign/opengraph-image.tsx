import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";

export const alt = "Light the forge · HEPH Machine Passport Campaign";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const BG = "#050505";
const INK = "#EDE8DF";
const HOT = "#FF5A1F";
const DIM = "#8A847B";
const LINE = "#1E1C1A";

export default async function Image() {
  const [black, bold] = await Promise.all([
    readFile(join(process.cwd(), "src/assets/fonts/BigShouldersDisplay-Black.ttf")),
    readFile(join(process.cwd(), "src/assets/fonts/BigShouldersDisplay-Bold.ttf")),
  ]);

  return new ImageResponse(
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        width: "100%",
        height: "100%",
        background: BG,
        color: INK,
        padding: 64,
        fontFamily: "Big Shoulders Display",
        fontWeight: 700,
        border: `2px solid ${LINE}`,
      }}
    >
      {/* Top Header Strip */}
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 28, color: HOT }}>
        <span>HEPH · MACHINE PASSPORT CAMPAIGN</span>
        <span style={{ border: `2px solid ${HOT}`, padding: "2px 14px", color: INK }}>
          ROBINHOOD CHAIN MAINNET · CHAIN 4663
        </span>
      </div>

      {/* Main Center Stage */}
      <div style={{ display: "flex", flexDirection: "column" }}>
        <div
          style={{
            display: "flex",
            fontWeight: 900,
            fontSize: 128,
            lineHeight: 0.95,
            textTransform: "uppercase",
            letterSpacing: "-0.02em",
          }}
        >
          LIGHT THE <span style={{ color: HOT, marginLeft: 20 }}>FORGE.</span>
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 24,
            marginTop: 28,
            fontSize: 42,
          }}
        >
          <span style={{ color: HOT, fontWeight: 900 }}>$100 / $25 USDG</span>
          <span style={{ color: DIM }}>·</span>
          <span style={{ color: INK }}>ONCHAIN IDENTITY &amp; TALOS SPEND LIMITS</span>
          <span style={{ color: DIM }}>·</span>
          <span style={{ color: DIM }}>CLOSES NOV 25</span>
        </div>
      </div>

      {/* Bottom Footer Strip */}
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 26, color: DIM }}>
        <span>HEPHFLEET.TECH/CAMPAIGN</span>
        <span>VERIFY ONCHAIN · EARN USDG REWARDS</span>
      </div>
    </div>,
    {
      ...size,
      fonts: [
        { name: "Big Shoulders Display", data: black, weight: 900, style: "normal" },
        { name: "Big Shoulders Display", data: bold, weight: 700, style: "normal" },
      ],
    },
  );
}
