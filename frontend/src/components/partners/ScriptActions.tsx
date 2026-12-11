"use client";

import { CopyButton } from "@/components/release/CopyButton";

/** Saves the generated script as a file, or copies it. */
export function ScriptActions({ script }: { script: string }) {
  function download() {
    const url = URL.createObjectURL(new Blob([script], { type: "text/javascript" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "machine-pay.mjs";
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="flex flex-wrap gap-3">
      <button type="button" className="btn" onClick={download}>
        Download machine-pay.mjs
      </button>
      <CopyButton value={script} label="the script" />
    </div>
  );
}
