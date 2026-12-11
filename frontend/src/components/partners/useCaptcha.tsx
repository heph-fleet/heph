"use client";

import { useCallback, useRef, useState } from "react";
import { Turnstile } from "@/components/sim/Turnstile";
import { API_BASE_URL } from "@/lib/api";

const SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "";
/** A backend on this computer accepts a fixed captcha token; a public one never does. */
const LOCAL_API = /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(API_BASE_URL);

/**
 * Asks the visitor to pass the captcha. `ask` resolves with a one-time token, or null when
 * the visitor closes the box. Render `prompt` once on the page.
 */
export function useCaptcha() {
  const [open, setOpen] = useState(false);
  const pending = useRef<((token: string | null) => void) | null>(null);

  const finish = useCallback((token: string | null) => {
    pending.current?.(token);
    pending.current = null;
    setOpen(false);
  }, []);

  const ask = useCallback((): Promise<string | null> => {
    if (!SITE_KEY) return Promise.resolve(LOCAL_API ? "local-captcha" : "");
    pending.current?.(null);
    return new Promise((resolve) => {
      pending.current = resolve;
      setOpen(true);
    });
  }, []);

  const prompt = open ? (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Captcha"
    >
      <div className="card w-full max-w-sm p-6 text-[var(--ink)] space-y-4">
        <p className="cap text-xs text-[var(--hot)] font-bold">Complete the check to continue</p>
        <Turnstile siteKey={SITE_KEY} onToken={finish} />
        <button type="button" className="btn ghost text-xs" onClick={() => finish(null)}>
          Cancel
        </button>
      </div>
    </div>
  ) : null;

  return { ask, prompt };
}
