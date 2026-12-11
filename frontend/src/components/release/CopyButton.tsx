"use client";

import { useState } from "react";
import styles from "./release.module.css";

export function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard access can be refused; the explorer link still shows the full value.
    }
  }

  return (
    <button type="button" onClick={copy} className={styles.copy} aria-label={`Copy ${label}`}>
      {copied ? "COPIED" : "COPY"}
    </button>
  );
}
