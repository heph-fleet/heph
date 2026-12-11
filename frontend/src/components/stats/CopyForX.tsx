"use client";

import { useState } from "react";
import styles from "./stats.module.css";

/** Copies text that was written on the server from the figures shown on the page. */
export function CopyForX({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard access can be refused; the figures stay on the page.
    }
  }

  return (
    <button
      type="button"
      onClick={copy}
      className={styles.copyX}
      aria-label={`Copy ${label} for X`}
    >
      {copied ? "COPIED" : "COPY FOR X"}
    </button>
  );
}
