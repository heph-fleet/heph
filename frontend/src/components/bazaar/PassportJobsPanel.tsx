"use client";

import { useEffect, useState } from "react";
import { BAZAAR_CHAIN_ID } from "@heph/shared/bazaar";
import { getExplorerBaseUrl } from "@heph/shared/chains";
import { API_BASE_URL } from "@/lib/api";
import {
  HIRE_LABEL,
  HIRE_PROOF_NOTICE,
  HIRE_STATE_LABEL,
  hireUiIsOn,
  shortMachine,
  type HireJob,
} from "@/lib/hire";
import { formatUtc, shortHex } from "@/lib/passport-format";
import styles from "./bazaar.module.css";

type Loaded =
  | { kind: "loading" }
  | { kind: "unavailable" }
  | { kind: "not_started" }
  | { kind: "live"; jobs: HireJob[] };

/** The passport's Jobs tab: jobs this machine hired or did, from machine records. */
export function PassportJobsPanel({ machineId }: { machineId: string }) {
  const [state, setState] = useState<Loaded>({ kind: "loading" });

  useEffect(() => {
    let mounted = true;
    fetch(`${API_BASE_URL}/v1/hire/machines/${machineId}/jobs`, { cache: "no-store" })
      .then(async (res): Promise<Loaded> => {
        const body = res.ok ? await res.json() : null;
        if (!body?.ok) return { kind: "unavailable" };
        return body.data.status === "live"
          ? { kind: "live", jobs: body.data.jobs as HireJob[] }
          : { kind: "not_started" };
      })
      .catch((): Loaded => ({ kind: "unavailable" }))
      .then((next) => mounted && setState(next));
    return () => {
      mounted = false;
    };
  }, [machineId]);

  const mine = machineId.toLowerCase();
  if (!hireUiIsOn()) return null;

  return (
    <div className="card tbltop">
      <div className="cap" style={{ marginBottom: 12, fontWeight: 700 }}>
        JOBS · HIRED AND DONE BY THIS MACHINE
      </div>
      {state.kind !== "live" || state.jobs.length === 0 ? (
        <p style={{ color: "var(--mut)", fontSize: 12 }}>
          {state.kind === "loading"
            ? "Loading job records…"
            : state.kind === "unavailable"
              ? "Job records are unavailable right now."
              : state.kind === "not_started"
                ? "Hire has not started yet."
                : "This machine has no job yet."}
        </p>
      ) : (
        <table className={`tbl ${styles.table}`}>
          <thead>
            <tr>
              <th>Role</th>
              <th>Other machine</th>
              <th>Amount</th>
              <th>Status</th>
              <th>Updated (UTC)</th>
              <th>Explorer</th>
            </tr>
          </thead>
          <tbody>
            {state.jobs.map((job) => {
              const asBuyer = job.buyerMachineId?.toLowerCase() === mine;
              const other = asBuyer ? job.providerMachineId : job.buyerMachineId;
              const tx = job.txHashes.at(-1);
              return (
                <tr key={job.jobId}>
                  <td data-label="Role">{asBuyer ? "Buyer" : "Provider"}</td>
                  <td data-label="Other machine">{other ? shortMachine(other) : "unknown"}</td>
                  <td data-label="Amount">
                    {job.amountUsdg ? `${job.amountUsdg} USDG` : "unknown"}
                  </td>
                  <td data-label="Status">{HIRE_STATE_LABEL[job.state] ?? job.state}</td>
                  <td data-label="Updated">{formatUtc(job.updatedAt)}</td>
                  <td data-label="Explorer">
                    {tx ? (
                      <a
                        href={`${getExplorerBaseUrl(BAZAAR_CHAIN_ID)}/tx/${tx}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ color: "var(--hot)" }}
                      >
                        {shortHex(tx)} ↗
                      </a>
                    ) : (
                      "none"
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <p style={{ color: "var(--mut)", fontSize: 11, marginTop: 12 }}>{HIRE_LABEL}</p>
      <p style={{ color: "var(--mut)", fontSize: 11, marginTop: 4 }}>{HIRE_PROOF_NOTICE}</p>
    </div>
  );
}
