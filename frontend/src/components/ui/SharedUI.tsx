"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

export function KeyValue({ items }: { items: Array<[string, ReactNode]> }) {
  return (
    <>
      {items.map(([label, value], i) => (
        <div key={i} className="kv">
          <span>{label}</span>
          <span>{value}</span>
        </div>
      ))}
    </>
  );
}

export function AnimatedNumber({
  to,
  decimals = 0,
  className,
}: {
  to: number;
  decimals?: number;
  className?: string;
}) {
  const [val, setVal] = useState(to);
  const ref = useRef<HTMLSpanElement>(null);
  const started = useRef(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    started.current = false;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && !started.current) {
          started.current = true;
          setVal(0);
          const t0 = performance.now();
          const duration = 1200;
          const tick = (now: number) => {
            const k = Math.min(1, (now - t0) / duration);
            const ease = 1 - Math.pow(1 - k, 3);
            setVal(to * ease);
            if (k < 1) {
              requestAnimationFrame(tick);
            } else {
              setVal(to);
            }
          };
          requestAnimationFrame(tick);
        }
      },
      { threshold: 0.2 },
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [to]);

  return (
    <span ref={ref} className={className}>
      {val.toFixed(decimals)}
    </span>
  );
}

export function ScrambleText({
  text,
  delay = 0,
  className,
}: {
  text: string;
  delay?: number;
  className?: string;
}) {
  const [display, setDisplay] = useState(text);
  const prevText = useRef(text);

  useEffect(() => {
    const chars = "█▓▒░/\\#<>$";
    const timer = setTimeout(() => {
      let n = 0;
      const interval = setInterval(() => {
        const next = text
          .split("")
          .map((ch, i) => {
            if (i < n) return ch;
            if (ch === " ") return " ";
            return chars[Math.floor(Math.random() * chars.length)];
          })
          .join("");
        setDisplay(next);
        n++;
        if (n > text.length + 1) {
          clearInterval(interval);
          setDisplay(text);
        }
      }, 38);
      return () => clearInterval(interval);
    }, delay);

    prevText.current = text;
    return () => clearTimeout(timer);
  }, [text, delay]);

  return <span className={className}>{display}</span>;
}
