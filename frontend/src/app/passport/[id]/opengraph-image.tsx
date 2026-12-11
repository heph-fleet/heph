import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { fetchPassport, formatUsdg, formatUtc, shortHex } from "@/lib/passport-server";

export const alt = "HEPH Machine Passport";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
// Live data (freeze/balance): no page cache; see the note in passport-server.ts.
export const dynamic = "force-dynamic";

// Satori supports neither variable fonts nor WOFF2: use static TTF (see docs PASS-009a).
const BG = "#050505";
const INK = "#EDE8DF";
const HOT = "#FF5A1F";
const DIM = "#8A847B";
const LINE = "#1E1C1A";

type Props = { params: Promise<{ id: string }> };

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export default async function Image({ params }: Props) {
  const { id } = await params;
  const [black, bold, result] = await Promise.all([
    readFile(join(process.cwd(), "src/assets/fonts/BigShouldersDisplay-Black.ttf")),
    readFile(join(process.cwd(), "src/assets/fonts/BigShouldersDisplay-Bold.ttf")),
    fetchPassport(id),
  ]);

  const p = result.status === "ok" ? result.data : null;
  const frozen = p ? p.status.machineFrozen || p.status.fleetFrozen : false;
  const title = p ? clip(p.label ?? shortHex(p.machineIdOnchain), 38) : "Machine Passport";
  // The title shrinks with length so it takes at most two lines and does not collide with the status line.
  const titleSize = title.length <= 18 ? 132 : title.length <= 28 ? 104 : 80;
  const statusText = !p ? "UNAVAILABLE" : frozen ? "FROZEN" : "ACTIVE";
  const statusColor = !p ? DIM : frozen ? "#FF3B30" : "#3DDC84";
  const facts = p
    ? [
        p.keyType === "hardware-attested" ? "HARDWARE KEY" : "SOFTWARE KEY",
        `DAILY CAP ${formatUsdg(p.policy.dailyCapUsdg)}`,
        `TIER ${p.tier.toUpperCase()}`,
      ]
    : ["ONCHAIN IDENTITY", "SPEND POLICY", "FREEZE STATUS"];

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
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 32, color: HOT }}>
        <span>HEPH · MACHINE PASSPORT</span>
        {p?.isReference || p?.isSimulation ? (
          <span style={{ border: `2px solid ${HOT}`, padding: "2px 14px" }}>
            {p.isSimulation ? "SIMULATION MACHINE" : "REFERENCE DEVICE"}
          </span>
        ) : null}
      </div>

      <div style={{ display: "flex", flexDirection: "column" }}>
        <div
          style={{
            display: "flex",
            fontWeight: 900,
            fontSize: titleSize,
            lineHeight: 1,
            textTransform: "uppercase",
          }}
        >
          {title}
        </div>
        <div
          style={{ display: "flex", alignItems: "center", gap: 28, marginTop: 28, fontSize: 44 }}
        >
          <span style={{ color: statusColor, fontWeight: 900 }}>{statusText}</span>
          {facts.map((f) => (
            <span key={f} style={{ color: DIM }}>
              {f}
            </span>
          ))}
        </div>
      </div>

      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 28, color: DIM }}>
        <span>ROBINHOOD CHAIN · NOT EXTERNALLY AUDITED</span>
        <span>{p ? `STATUS AS OF ${formatUtc(p.updatedAt).toUpperCase()}` : "HEPHFLEET.TECH"}</span>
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
