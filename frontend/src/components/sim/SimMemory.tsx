"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { fetchMachineMemory, fetchMemoryRecordProof } from "@/lib/api";
import { verifySingleBundleInBrowser, type BrowserVerifyResult } from "@/lib/anamnesis-verify";
import { SimTitleIcon } from "./SimIcons";

export function useSimMemory(machineId: string | undefined) {
  return useQuery({
    queryKey: ["simMemory", machineId],
    queryFn: () => fetchMachineMemory(machineId!, { limit: 5 }),
    enabled: Boolean(machineId),
    refetchInterval: 10_000,
    retry: false,
  });
}

/** The robot's newest Anamnesis record, verifiable in the visitor's browser. */
export function SimMemory({ machineId, passport }: { machineId: string; passport: string }) {
  const memory = useSimMemory(machineId);
  const latest = memory.data?.items.reduce<(typeof memory.data.items)[number] | null>(
    (newest, item) => (!newest || item.seq > newest.seq ? item : newest),
    null,
  );
  const [checking, setChecking] = useState(false);
  const [checked, setChecked] = useState<{ seq: number; result: BrowserVerifyResult } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  async function verify(seq: number) {
    setChecking(true);
    setFailure(null);
    setChecked(null);
    try {
      const bundle = await fetchMemoryRecordProof(machineId, seq);
      setChecked({ seq, result: await verifySingleBundleInBrowser(bundle) });
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Verification failed");
    } finally {
      setChecking(false);
    }
  }

  const report = checked?.result.report;
  return (
    <section className="sim-box">
      <div className="passport-mod-header">
        <div className="sim-title">
          <SimTitleIcon name="memory" />
          <h2 className="passport-mod-tag sim-h">Machine memory</h2>
        </div>
      </div>
      {memory.isError ? (
        <p className="sim-muted">The record cannot be loaded right now.</p>
      ) : !latest ? (
        <p className="sim-muted">{memory.isPending ? "Loading…" : "No record yet."}</p>
      ) : (
        <>
          <p className="mono sim-small">
            #{latest.seq} · {latest.typeName} · {latest.finality}
          </p>
          <p>{latest.summary}</p>
          <button
            type="button"
            className="btn ghost sim-small-btn"
            disabled={checking}
            onClick={() => verify(latest.seq)}
          >
            {checking ? "Verifying…" : "Verify in my browser"}
          </button>
        </>
      )}
      {report && (
        <p className={`mono sim-small ${report.status === "VALID" ? "ok" : "bad"}`} role="status">
          Record #{checked.seq}: {report.status}
          {report.status === "VALID" && report.anchoredRecords === 0
            ? " (not yet anchored onchain)"
            : ""}
          {report.status === "INVALID" && report.reason ? ` · ${report.reason}` : ""}
        </p>
      )}
      {failure && <p className="mono sim-small bad">{failure}</p>}
      <p className="sim-small">
        <Link href={passport}>Open the full record →</Link>
      </p>
    </section>
  );
}
