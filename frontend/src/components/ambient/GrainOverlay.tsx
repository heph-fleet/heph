"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

export function GrainOverlay() {
  const pathname = usePathname();

  useEffect(() => {
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const handlePointerMove = (e: PointerEvent) => {
      const d = document.documentElement.style;
      d.setProperty("--mx", `${e.clientX}px`);
      d.setProperty("--my", `${e.clientY}px`);

      // Card 3D tilt effect on hover
      const target = e.target as HTMLElement | null;
      const card = target?.closest?.(".card") as HTMLElement | null;
      if (card) {
        const r = card.getBoundingClientRect();
        const x = (e.clientX - r.left) / r.width;
        const y = (e.clientY - r.top) / r.height;
        card.style.setProperty("--px", `${x * 100}%`);
        card.style.setProperty("--py", `${y * 100}%`);
        if (card.hasAttribute("data-tilt") && !reducedMotion) {
          card.style.transform = `perspective(900px) rotateY(${(x - 0.5) * 10}deg) rotateX(${(0.5 - y) * 10}deg)`;
        }
      }

      document.querySelectorAll<HTMLElement>(".card[data-tilt]").forEach((k) => {
        if (k !== card) k.style.transform = "";
      });

      // Magnetic button physics
      const btn = target?.closest?.(".btn") as HTMLElement | null;
      document.querySelectorAll<HTMLElement>(".btn").forEach((k) => {
        if (k !== btn) k.style.translate = "";
      });
      if (btn && !reducedMotion) {
        const q = btn.getBoundingClientRect();
        btn.style.translate = `${(e.clientX - q.left - q.width / 2) * 0.18}px ${(e.clientY - q.top - q.height / 2) * 0.25}px`;
      }
    };

    window.addEventListener("pointermove", handlePointerMove);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
    };
  }, [pathname]);

  const isHome = pathname === "/";

  return (
    <>
      <div className={`spot ${isHome ? "swarm-bg-target" : ""}`.trim()} aria-hidden="true" />
      <div className="grain" aria-hidden="true" />
    </>
  );
}
