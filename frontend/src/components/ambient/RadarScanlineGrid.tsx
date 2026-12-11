"use client";

import { usePathname } from "next/navigation";

/**
 * Ambient Background Radar Grid & Scanline Component (Recommendation 1)
 *
 * Gives atmospheric visual depth "living hardware telemetry"
 * across all subpages without hurting text readability or the mouse cursor.
 * Automatically adapts to the CSS theme tokens (Blueprint Ceramic, Obsidian Forge, etc.).
 */
export function RadarScanlineGrid() {
  const pathname = usePathname();

  // The landing page ("/") uses the pure canonical 3D MoltenScene without the subpage ambient grid.
  if (pathname === "/") return null;
  // The simulator has the grid only: a moving beam would compete with its 3D scene.
  const still = pathname === "/sim";

  return (
    <div className="ambient-radar-grid" aria-hidden="true" key={pathname}>
      <div className="ambient-grid-pattern" />
      {!still && <div className="ambient-radar-beam" />}
    </div>
  );
}
