"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import Link from "next/link";
import { useAccount } from "wagmi";
import { useWallet } from "@/providers/WalletContext";
import { getAuthHeaders, logoutAuth } from "@/lib/api";

interface AdminSubmission {
  id: number;
  tier: "real_machine" | "passport";
  queueNumber: number;
  machineId: string;
  machineIdOnchain: string;
  operatorWallet: string;
  payoutWallet: string;
  name: string;
  emailMasked: string;
  xHandle: string;
  videoUrl?: string;
  machineType?: string;
  machineDescription?: string;
  displayPublic: boolean;
  risks: string[];
  status: "pending" | "approved" | "rejected" | "paid";
  rejectionReason?: string;
  payoutTxHash?: string;
  submittedAt: string;
  reviewedAt?: string;
}

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001";

export function AdminCampaignView() {
  const { address, isConnected } = useAccount();
  const { signInWithEthereum } = useWallet();
  const [adminKey, setAdminKey] = useState<string>("");
  const [authenticated, setAuthenticated] = useState<boolean>(false);
  const [authMethod, setAuthMethod] = useState<"key" | "wallet" | null>(null);
  const [authenticatedWallet, setAuthenticatedWallet] = useState<string | null>(null);
  const [isTeamWallet, setIsTeamWallet] = useState<boolean>(false);
  const [submissions, setSubmissions] = useState<AdminSubmission[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [selectedTier, setSelectedTier] = useState<string>("all");
  const [selectedStatus, setSelectedStatus] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");

  // Modals for actions
  const [actionTarget, setActionTarget] = useState<AdminSubmission | null>(null);
  const [actionType, setActionType] = useState<"approve" | "reject" | "mark_paid" | null>(null);
  const [actionReason, setActionReason] = useState<string>("");
  const [actionTxHash, setActionTxHash] = useState<string>("");
  const [actionError, setActionError] = useState<string | null>(null);
  const [submittingAction, setSubmittingAction] = useState<boolean>(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // $100 Real Machine Review Checklist
  const [checklist, setChecklist] = useState({
    physicalMachine: false,
    machineIdVisible: false,
    passportVisible: false,
    sameXHandle: false,
    authenticVideo: false,
  });

  // Verify whether the currently connected wallet is in the team admin whitelist
  useEffect(() => {
    if (!address || !isConnected) {
      setIsTeamWallet(false);
      return;
    }
    let active = true;
    fetch(`${API_BASE}/v1/campaign/admin/is-team-wallet?address=${address.toLowerCase()}`)
      .then((res) => res.json())
      .then((data) => {
        if (active) {
          setIsTeamWallet(Boolean(data.ok && data.isTeam));
        }
      })
      .catch(() => {
        if (active) setIsTeamWallet(false);
      });

    return () => {
      active = false;
    };
  }, [address, isConnected]);

  // Auto-logout when wallet is disconnected or switched while authenticated as wallet
  useEffect(() => {
    if (authenticated && authMethod === "wallet") {
      if (!isConnected || !address || address.toLowerCase() !== authenticatedWallet) {
        setAuthenticated(false);
        setAuthMethod(null);
        setAuthenticatedWallet(null);
        setSubmissions([]);
        setError("Team wallet disconnected or switched. Please authenticate again.");
      }
    }
  }, [authenticated, authMethod, isConnected, address, authenticatedWallet]);

  const handleLogout = () => {
    // A wallet sign-in holds a server session; end it too.
    if (authMethod === "wallet") void logoutAuth();
    setAuthenticated(false);
    setAuthMethod(null);
    setAuthenticatedWallet(null);
    setSubmissions([]);
    if (typeof window !== "undefined") {
      localStorage.removeItem("heph_admin_key");
    }
  };

  const fetchSubmissions = useCallback(
    async (auth?: string | { key?: string; wallet?: string }) => {
      setLoading(true);
      setError(null);
      try {
        const key = typeof auth === "string" ? auth : auth?.key;
        const wallet = typeof auth === "string" ? undefined : auth?.wallet;

        const headers: Record<string, string> = { ...getAuthHeaders() };
        if (key) headers["x-admin-key"] = key;

        const res = await fetch(`${API_BASE}/v1/campaign/admin/submissions`, {
          headers,
          credentials: "include",
        });

        if (!res.ok) {
          if (res.status === 401) {
            throw new Error(
              wallet
                ? `Unauthorized: sign in with a team wallet. ${wallet.slice(0, 6)}...${wallet.slice(-4)} has no team session.`
                : "Invalid admin key. Please check your secret key.",
            );
          }
          throw new Error(`Failed to load submissions (HTTP ${res.status})`);
        }

        const json = await res.json();
        if (json.ok) {
          setSubmissions(json.data || []);
          setAuthenticated(true);
          if (wallet) {
            setAuthMethod("wallet");
            setAuthenticatedWallet(wallet.toLowerCase());
          } else if (key) {
            setAuthMethod("key");
            setAuthenticatedWallet(null);
            if (typeof window !== "undefined") {
              localStorage.setItem("heph_admin_key", key);
            }
          }
        } else {
          throw new Error(json.error || "Failed to load submissions");
        }
      } catch (err: unknown) {
        let msg = err instanceof Error ? err.message : "Failed to authenticate";
        if (msg.includes("Failed to fetch") || msg.includes("NetworkError")) {
          msg = `Cannot connect to backend API at ${API_BASE}. Make sure the backend server is running (bun run dev:backend).`;
        }
        setError(msg);
        setAuthenticated(false);
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  // Try auto-loading key from storage on mount
  useEffect(() => {
    if (typeof window !== "undefined") {
      const stored = localStorage.getItem("heph_admin_key");
      if (stored) {
        setAdminKey(stored);
        fetchSubmissions({ key: stored });
      }
    }
  }, [fetchSubmissions]);

  const handleLogin = (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminKey.trim()) return;
    fetchSubmissions({ key: adminKey.trim() });
  };

  const handleCopy = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleExecuteAction = async () => {
    if (!actionTarget || !actionType) return;
    setActionError(null);
    if (actionType === "reject" && !actionReason.trim()) {
      setActionError("A rejection reason is required.");
      return;
    }
    if (actionType === "mark_paid" && !actionTxHash.trim()) {
      setActionError("Payout transaction hash is required.");
      return;
    }

    setSubmittingAction(true);
    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        ...getAuthHeaders(),
      };
      if (adminKey) headers["x-admin-key"] = adminKey;

      const res = await fetch(`${API_BASE}/v1/campaign/admin/review`, {
        method: "POST",
        headers,
        credentials: "include",
        body: JSON.stringify({
          id: actionTarget.id,
          action: actionType,
          rejectionReason: actionType === "reject" ? actionReason.trim() : undefined,
          payoutTxHash: actionType === "mark_paid" ? actionTxHash.trim() : undefined,
        }),
      });

      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || `Failed to ${actionType} submission`);
      }

      // Refresh list
      await fetchSubmissions({ key: adminKey || undefined, wallet: address?.toLowerCase() });
      setActionTarget(null);
      setActionType(null);
      setActionReason("");
      setActionTxHash("");
      setActionError(null);
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : "Action failed");
    } finally {
      setSubmittingAction(false);
    }
  };

  // Metrics computation
  const metrics = useMemo(() => {
    const total = submissions.length;
    const pending = submissions.filter((s) => s.status === "pending").length;
    const approved = submissions.filter((s) => s.status === "approved").length;
    const paid = submissions.filter((s) => s.status === "paid").length;
    const rejected = submissions.filter((s) => s.status === "rejected").length;

    // Budget committed: approved & paid entries
    const committedUsdg = submissions
      .filter((s) => s.status === "approved" || s.status === "paid")
      .reduce((acc, curr) => acc + (curr.tier === "real_machine" ? 100 : 25), 0);

    return { total, pending, approved, paid, rejected, committedUsdg };
  }, [submissions]);

  // Filtered list
  const filteredSubmissions = useMemo(() => {
    return submissions.filter((item) => {
      if (selectedTier !== "all" && item.tier !== selectedTier) return false;
      if (selectedStatus !== "all" && item.status !== selectedStatus) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const match =
          item.machineId.toLowerCase().includes(q) ||
          item.operatorWallet.toLowerCase().includes(q) ||
          item.payoutWallet.toLowerCase().includes(q) ||
          item.xHandle.toLowerCase().includes(q) ||
          item.name.toLowerCase().includes(q);
        if (!match) return false;
      }
      return true;
    });
  }, [submissions, selectedTier, selectedStatus, searchQuery]);

  // Export CSV function
  const handleExportCsv = () => {
    const headers = [
      "Queue Number",
      "Status",
      "Tier",
      "Reward USDG",
      "Machine ID",
      "Operator Wallet",
      "Payout Wallet",
      "Participant Name",
      "Masked Email",
      "X Handle",
      "Video Link",
      "Risks",
      "Rejection Reason",
      "Payout Tx Hash",
      "Submitted At (UTC)",
    ];

    const rows = filteredSubmissions.map((s) => [
      s.queueNumber,
      s.status.toUpperCase(),
      s.tier === "real_machine" ? "Real Machine ($100)" : "Passport ($25)",
      s.tier === "real_machine" ? "100" : "25",
      `"${s.machineId}"`,
      `"${s.operatorWallet}"`,
      `"${s.payoutWallet}"`,
      `"${s.name.replace(/"/g, '""')}"`,
      `"${s.emailMasked}"`,
      `"${s.xHandle}"`,
      `"${s.videoUrl || ""}"`,
      `"${(s.risks || []).join("; ")}"`,
      `"${s.rejectionReason || ""}"`,
      `"${s.payoutTxHash || ""}"`,
      `"${s.submittedAt}"`,
    ]);

    const csvContent =
      "data:text/csv;charset=utf-8," +
      [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");

    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute(
      "download",
      `heph-campaign-submissions-${new Date().toISOString().slice(0, 10)}.csv`,
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div style={{ maxWidth: 1280, margin: "0 auto", padding: "40px 20px" }}>
      {/* Top Breadcrumb */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: 24,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <Link
            href="/campaign"
            className="btn btn-outline"
            style={{ fontSize: "11px", padding: "4px 10px" }}
          >
            ← BACK TO CAMPAIGN
          </Link>
          <span className="cap" style={{ letterSpacing: "0.08em" }}>
            INTERNAL OPERATOR // CAMPAIGN REVIEW DASHBOARD
          </span>
        </div>
        {authenticated && (
          <button
            type="button"
            className="btn btn-outline"
            style={{
              fontSize: "11px",
              padding: "4px 10px",
              borderColor: "var(--bad)",
              color: "var(--bad)",
            }}
            onClick={handleLogout}
          >
            LOGOUT
          </button>
        )}
      </div>

      <div style={{ marginBottom: 32 }}>
        <h1 style={{ font: "800 clamp(24px, 4vw, 36px) var(--display)", margin: "0 0 8px" }}>
          Machine Passport <span className="hot">Submissions Review</span>
        </h1>
        <p className="lead" style={{ margin: 0, fontSize: "14px" }}>
          Verify machine video proofs, inspect on-chain identities, approve reward queues, and
          batch-export Safe payout lists.
        </p>
      </div>

      {/* Authentication Gate */}
      {!authenticated ? (
        <div className="panel" style={{ maxWidth: 480, margin: "40px auto", padding: 32 }}>
          <span className="cap" style={{ color: "var(--hot)", fontWeight: 700 }}>
            TEAM WALLET / ADMIN AUTH REQUIRED
          </span>
          <h2 style={{ font: "800 24px var(--display)", margin: "8px 0 16px" }}>
            Authorize Operator Access
          </h2>
          <p className="cap" style={{ marginBottom: 20 }}>
            Enter the admin review secret or connect an authorized team multisig wallet.
          </p>

          <form
            onSubmit={handleLogin}
            style={{ display: "flex", flexDirection: "column", gap: 16 }}
          >
            <div>
              <label
                htmlFor="adminKey"
                className="cap"
                style={{ display: "block", marginBottom: 6 }}
              >
                Admin Secret Key
              </label>
              <input
                id="adminKey"
                type="password"
                value={adminKey}
                onChange={(e) => setAdminKey(e.target.value)}
                placeholder="Enter secret key..."
                style={{ width: "100%" }}
              />
            </div>

            {error && (
              <div
                className="panel"
                style={{
                  background: "rgba(235, 78, 61, 0.1)",
                  borderColor: "var(--bad)",
                  padding: 12,
                }}
              >
                <span className="cap bad" style={{ display: "block" }}>
                  {error}
                </span>
              </div>
            )}

            <button
              type="submit"
              className="btn"
              disabled={loading}
              style={{ width: "100%", justifyContent: "center" }}
            >
              {loading ? "VERIFYING..." : "ENTER DASHBOARD →"}
            </button>
          </form>

          {address && isConnected && isTeamWallet && (
            <div style={{ marginTop: 20, paddingTop: 16, borderTop: "1px solid var(--ln)" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 6 }}>
                <span style={{ color: "var(--ok)", fontSize: "10px" }}>●</span>
                <span
                  className="cap"
                  style={{ fontSize: "10px", color: "var(--ok)", fontWeight: 700 }}
                >
                  AUTHORIZED TEAM OPERATOR DETECTED
                </span>
              </div>
              <p
                style={{
                  fontFamily: "var(--m)",
                  fontSize: "11px",
                  color: "var(--ink)",
                  wordBreak: "break-all",
                  margin: "0 0 12px",
                }}
              >
                {address}
              </p>
              <button
                type="button"
                className="btn btn-outline"
                style={{
                  width: "100%",
                  justifyContent: "center",
                  fontSize: "12px",
                  border: "2px solid var(--hot)",
                  color: "var(--ink)",
                  background: "var(--bg-card)",
                  fontWeight: 800,
                  cursor: "pointer",
                  minHeight: "44px",
                }}
                onClick={async () => {
                  if (await signInWithEthereum(address)) {
                    await fetchSubmissions({ wallet: address.toLowerCase() });
                  } else {
                    setError("Wallet sign-in was not completed.");
                  }
                }}
                disabled={loading}
              >
                <span style={{ color: "var(--hot)", marginRight: 8, fontSize: "14px" }}>✦</span>
                {loading ? "VERIFYING WALLET..." : "SIGN IN AS TEAM WALLET →"}
              </button>
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Summary Cards */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
              gap: 16,
              marginBottom: 32,
            }}
          >
            <div className="panel" style={{ padding: 16 }}>
              <span className="cap">TOTAL SUBMISSIONS</span>
              <strong style={{ font: "800 28px var(--display)", display: "block", marginTop: 4 }}>
                {metrics.total}
              </strong>
            </div>
            <div className="panel" style={{ padding: 16, borderColor: "var(--hot)" }}>
              <span className="cap" style={{ color: "var(--hot)" }}>
                PENDING REVIEW
              </span>
              <strong
                style={{
                  font: "800 28px var(--display)",
                  color: "var(--hot)",
                  display: "block",
                  marginTop: 4,
                }}
              >
                {metrics.pending}
              </strong>
            </div>
            <div className="panel" style={{ padding: 16 }}>
              <span className="cap">APPROVED</span>
              <strong
                style={{
                  font: "800 28px var(--display)",
                  color: "var(--ok)",
                  display: "block",
                  marginTop: 4,
                }}
              >
                {metrics.approved}
              </strong>
            </div>
            <div className="panel" style={{ padding: 16 }}>
              <span className="cap">PAID</span>
              <strong style={{ font: "800 28px var(--display)", display: "block", marginTop: 4 }}>
                {metrics.paid}
              </strong>
            </div>
            <div className="panel" style={{ padding: 16 }}>
              <span className="cap">COMMITTED REWARDS</span>
              <strong style={{ font: "800 28px var(--display)", display: "block", marginTop: 4 }}>
                ${metrics.committedUsdg}{" "}
                <span style={{ fontSize: "14px", color: "var(--dim)" }}>/ $800 USDG</span>
              </strong>
            </div>
          </div>

          {/* Action Toolbar */}
          <div
            className="panel"
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: 16,
              padding: 16,
              marginBottom: 20,
            }}
          >
            <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
              <input
                type="text"
                placeholder="Search machine, wallet, handle, name..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                style={{ minWidth: 260, fontSize: "12px", padding: "6px 12px" }}
              />

              <select
                aria-label="Filter by Tier"
                value={selectedTier}
                onChange={(e) => setSelectedTier(e.target.value)}
                style={{
                  background: "var(--bg)",
                  color: "var(--ink)",
                  border: "1px solid var(--ln)",
                  padding: "6px 10px",
                  fontSize: "12px",
                }}
              >
                <option value="all">All Tiers</option>
                <option value="real_machine">Real Machine ($100)</option>
                <option value="passport">Passport Only ($25)</option>
              </select>

              <select
                aria-label="Filter by Status"
                value={selectedStatus}
                onChange={(e) => setSelectedStatus(e.target.value)}
                style={{
                  background: "var(--bg)",
                  color: "var(--ink)",
                  border: "1px solid var(--ln)",
                  padding: "6px 10px",
                  fontSize: "12px",
                }}
              >
                <option value="all">All Statuses</option>
                <option value="pending">Pending</option>
                <option value="approved">Approved</option>
                <option value="paid">Paid</option>
                <option value="rejected">Rejected</option>
              </select>
            </div>

            <div style={{ display: "flex", gap: 10 }}>
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => fetchSubmissions(adminKey)}
                disabled={loading}
                style={{ fontSize: "11px", padding: "6px 12px" }}
              >
                {loading ? "REFRESHING..." : "↻ REFRESH"}
              </button>
              <button
                type="button"
                className="btn"
                onClick={handleExportCsv}
                style={{ fontSize: "11px", padding: "6px 12px" }}
              >
                ↓ EXPORT CSV ({filteredSubmissions.length})
              </button>
            </div>
          </div>

          {/* Submissions Table */}
          <div
            style={{
              overflowX: "auto",
              border: "1px solid var(--ln)",
              background: "var(--bg-panel)",
            }}
          >
            <table
              style={{
                width: "100%",
                borderCollapse: "collapse",
                textAlign: "left",
                fontSize: "12px",
              }}
            >
              <thead>
                <tr
                  style={{
                    borderBottom: "1px solid var(--ln-strong)",
                    background: "rgba(255,255,255,0.02)",
                  }}
                >
                  <th style={{ padding: "12px 14px", fontFamily: "var(--m)" }}>Q#</th>
                  <th style={{ padding: "12px 14px", fontFamily: "var(--m)" }}>TIER</th>
                  <th style={{ padding: "12px 14px", fontFamily: "var(--m)" }}>
                    MACHINE ID & PASSPORT
                  </th>
                  <th style={{ padding: "12px 14px", fontFamily: "var(--m)" }}>
                    OPERATOR / PAYOUT
                  </th>
                  <th style={{ padding: "12px 14px", fontFamily: "var(--m)" }}>PARTICIPANT</th>
                  <th style={{ padding: "12px 14px", fontFamily: "var(--m)" }}>VIDEO / PROOF</th>
                  <th style={{ padding: "12px 14px", fontFamily: "var(--m)" }}>STATUS</th>
                  <th style={{ padding: "12px 14px", fontFamily: "var(--m)", textAlign: "right" }}>
                    ACTIONS
                  </th>
                </tr>
              </thead>
              <tbody>
                {filteredSubmissions.length === 0 ? (
                  <tr>
                    <td
                      colSpan={8}
                      style={{ padding: 32, textAlign: "center", color: "var(--dim)" }}
                    >
                      No submissions found matching criteria.
                    </td>
                  </tr>
                ) : (
                  filteredSubmissions.map((s) => {
                    const isReal = s.tier === "real_machine";
                    return (
                      <tr
                        key={s.id}
                        style={{
                          borderBottom: "1px solid var(--ln)",
                          background:
                            s.status === "pending" ? "rgba(255, 90, 31, 0.02)" : undefined,
                        }}
                      >
                        {/* Queue Number */}
                        <td
                          style={{ padding: "12px 14px", fontFamily: "var(--m)", fontWeight: 800 }}
                        >
                          #{s.queueNumber}
                        </td>

                        {/* Tier */}
                        <td style={{ padding: "12px 14px" }}>
                          <span
                            className="badge"
                            style={{
                              borderColor: isReal ? "var(--hot)" : "var(--ln-strong)",
                              color: isReal ? "var(--hot)" : "var(--ink)",
                              fontSize: "10px",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {isReal ? "$100 REAL" : "$25 PASSPORT"}
                          </span>
                        </td>

                        {/* Machine ID */}
                        <td style={{ padding: "12px 14px" }}>
                          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                              <span style={{ fontFamily: "var(--m)", fontWeight: 700 }}>
                                {s.machineId.slice(0, 10)}…{s.machineId.slice(-6)}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleCopy(s.machineId, `m-${s.id}`)}
                                style={{
                                  background: "none",
                                  border: "none",
                                  cursor: "pointer",
                                  color: "var(--dim)",
                                  fontSize: "10px",
                                }}
                                title="Copy full Machine ID"
                              >
                                {copiedId === `m-${s.id}` ? "COPIED" : "COPY"}
                              </button>
                            </div>
                            <Link
                              href={`/passport/${s.machineId}`}
                              target="_blank"
                              style={{
                                color: "var(--hot)",
                                textDecoration: "none",
                                fontSize: "11px",
                              }}
                            >
                              Open Passport ↗
                            </Link>
                          </div>
                        </td>

                        {/* Operator & Payout */}
                        <td
                          style={{ padding: "12px 14px", fontFamily: "var(--m)", fontSize: "11px" }}
                        >
                          <div>
                            <span style={{ color: "var(--dim)", fontSize: "9px" }}>OP: </span>
                            {s.operatorWallet.slice(0, 6)}…{s.operatorWallet.slice(-4)}
                          </div>
                          <div>
                            <span style={{ color: "var(--dim)", fontSize: "9px" }}>PAY: </span>
                            {s.payoutWallet.slice(0, 6)}…{s.payoutWallet.slice(-4)}
                          </div>
                        </td>

                        {/* Participant info */}
                        <td style={{ padding: "12px 14px" }}>
                          <div style={{ fontWeight: 600 }}>{s.name}</div>
                          <div style={{ color: "var(--dim)", fontSize: "11px" }}>
                            {s.emailMasked}
                          </div>
                          <div style={{ color: "var(--hot)", fontSize: "11px" }}>{s.xHandle}</div>
                          {(s.risks || []).map((r, idx) => (
                            <span
                              key={idx}
                              className="badge"
                              style={{
                                fontSize: "9px",
                                padding: "1px 5px",
                                marginTop: 4,
                                borderColor: r.includes("student") ? "var(--ok)" : "var(--bad)",
                                color: r.includes("student") ? "var(--ok)" : "var(--bad)",
                              }}
                            >
                              {r}
                            </span>
                          ))}
                        </td>

                        {/* Video / Proof */}
                        <td style={{ padding: "12px 14px" }}>
                          {s.videoUrl ? (
                            <a
                              href={s.videoUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="btn btn-outline"
                              style={{
                                fontSize: "10px",
                                padding: "3px 8px",
                                borderColor: "var(--hot)",
                                color: "var(--hot)",
                              }}
                            >
                              WATCH VIDEO ↗
                            </a>
                          ) : (
                            <span style={{ color: "var(--dim)", fontSize: "11px" }}>
                              N/A (Passport)
                            </span>
                          )}
                          {s.machineType && (
                            <div style={{ fontSize: "10px", color: "var(--dim)", marginTop: 4 }}>
                              Type: {s.machineType}
                            </div>
                          )}
                        </td>

                        {/* Status */}
                        <td style={{ padding: "12px 14px" }}>
                          <span
                            className="badge"
                            style={{
                              borderColor:
                                s.status === "approved"
                                  ? "var(--ok)"
                                  : s.status === "paid"
                                    ? "#4DA3FF"
                                    : s.status === "rejected"
                                      ? "var(--bad)"
                                      : "var(--hot)",
                              color:
                                s.status === "approved"
                                  ? "var(--ok)"
                                  : s.status === "paid"
                                    ? "#4DA3FF"
                                    : s.status === "rejected"
                                      ? "var(--bad)"
                                      : "var(--hot)",
                              fontWeight: 700,
                              fontSize: "10px",
                            }}
                          >
                            ● {s.status.toUpperCase()}
                          </span>
                          {s.rejectionReason && (
                            <div style={{ color: "var(--bad)", fontSize: "10px", marginTop: 4 }}>
                              Reason: {s.rejectionReason}
                            </div>
                          )}
                          {s.payoutTxHash && (
                            <div style={{ fontSize: "10px", marginTop: 4 }}>
                              <a
                                href={`https://robinhoodchain.blockscout.com/tx/${s.payoutTxHash}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                style={{ color: "var(--dim)" }}
                              >
                                Tx: {s.payoutTxHash.slice(0, 8)}… ↗
                              </a>
                            </div>
                          )}
                        </td>

                        {/* Action Buttons */}
                        <td style={{ padding: "12px 14px", textAlign: "right" }}>
                          <div
                            style={{
                              display: "flex",
                              gap: 6,
                              justifyContent: "flex-end",
                              flexWrap: "wrap",
                            }}
                          >
                            {s.status === "pending" && (
                              <>
                                <button
                                  type="button"
                                  className="btn"
                                  style={{
                                    fontSize: "10px",
                                    padding: "3px 8px",
                                    background: "var(--ok)",
                                    borderColor: "var(--ok)",
                                    color: "#000",
                                  }}
                                  onClick={() => {
                                    setChecklist({
                                      physicalMachine: false,
                                      machineIdVisible: false,
                                      passportVisible: false,
                                      sameXHandle: false,
                                      authenticVideo: false,
                                    });
                                    setActionTarget(s);
                                    setActionType("approve");
                                  }}
                                >
                                  APPROVE
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-outline"
                                  style={{
                                    fontSize: "10px",
                                    padding: "3px 8px",
                                    borderColor: "var(--bad)",
                                    color: "var(--bad)",
                                  }}
                                  onClick={() => {
                                    setActionTarget(s);
                                    setActionType("reject");
                                  }}
                                >
                                  REJECT
                                </button>
                              </>
                            )}
                            {s.status === "approved" && (
                              <button
                                type="button"
                                className="btn"
                                style={{
                                  fontSize: "10px",
                                  padding: "3px 8px",
                                  background: "#4DA3FF",
                                  borderColor: "#4DA3FF",
                                  color: "#000",
                                }}
                                onClick={() => {
                                  setActionTarget(s);
                                  setActionType("mark_paid");
                                }}
                              >
                                MARK PAID
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Action Modal (Approve / Reject / Mark Paid) */}
          {actionTarget && actionType && (
            <div
              style={{
                position: "fixed",
                inset: 0,
                background: "rgba(0,0,0,0.85)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                zIndex: 9999,
                padding: 20,
              }}
            >
              <div
                className="panel"
                style={{ width: "100%", maxWidth: 520, background: "var(--bg-panel)", padding: 24 }}
              >
                <span className="cap" style={{ color: "var(--hot)" }}>
                  CONFIRM ACTION // {actionType.toUpperCase()}
                </span>
                <h3 style={{ font: "800 22px var(--display)", margin: "8px 0 16px" }}>
                  Submission #{actionTarget.queueNumber} · {actionTarget.name}
                </h3>

                {actionError && (
                  <div
                    style={{
                      color: "var(--hot)",
                      fontSize: "12px",
                      marginBottom: "14px",
                      padding: "8px 12px",
                      border: "1px solid var(--hot)",
                      background: "rgba(255, 90, 31, 0.08)",
                      fontFamily: "var(--m)",
                    }}
                  >
                    {actionError}
                  </div>
                )}

                <div className="kv" style={{ marginBottom: 8 }}>
                  <span>Machine ID</span>
                  <span style={{ fontFamily: "var(--m)" }}>
                    {actionTarget.machineId.slice(0, 16)}…
                  </span>
                </div>
                <div className="kv" style={{ marginBottom: 8 }}>
                  <span>Tier</span>
                  <span>{actionTarget.tier === "real_machine" ? "$100 USDG" : "$25 USDG"}</span>
                </div>
                <div className="kv" style={{ marginBottom: 16 }}>
                  <span>Payout Wallet</span>
                  <span style={{ fontFamily: "var(--m)" }}>{actionTarget.payoutWallet}</span>
                </div>

                {actionType === "approve" && (
                  <div>
                    <p className="cap" style={{ marginBottom: 16 }}>
                      Are you sure you want to approve this submission? It will be granted an
                      official reward slot and shown publicly on the campaign and passport pages
                      with the Community Machine label.
                    </p>

                    {actionTarget.tier === "real_machine" && (
                      <div
                        style={{
                          background: "var(--bg-card)",
                          border: "1px solid var(--ln)",
                          padding: "16px",
                          marginBottom: "20px",
                        }}
                      >
                        <span
                          className="cap"
                          style={{
                            color: "var(--hot)",
                            display: "block",
                            marginBottom: 10,
                            fontWeight: 700,
                          }}
                        >
                          $100 REAL MACHINE VERIFICATION CHECKLIST (MANDATORY)
                        </span>
                        <div
                          style={{
                            display: "flex",
                            flexDirection: "column",
                            gap: 10,
                            fontSize: "12px",
                          }}
                        >
                          <label
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: 8,
                              cursor: "pointer",
                            }}
                          >
                            <input
                              type="checkbox"
                              checked={checklist.physicalMachine}
                              onChange={(e) =>
                                setChecklist((prev) => ({
                                  ...prev,
                                  physicalMachine: e.target.checked,
                                }))
                              }
                            />
                            <span>Video shows real physical machine, not picture/render</span>
                          </label>
                          <label
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: 8,
                              cursor: "pointer",
                            }}
                          >
                            <input
                              type="checkbox"
                              checked={checklist.machineIdVisible}
                              onChange={(e) =>
                                setChecklist((prev) => ({
                                  ...prev,
                                  machineIdVisible: e.target.checked,
                                }))
                              }
                            />
                            <span>
                              Machine ID is visible in the video (screen, sticker, or paper)
                            </span>
                          </label>
                          <label
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: 8,
                              cursor: "pointer",
                            }}
                          >
                            <input
                              type="checkbox"
                              checked={checklist.passportVisible}
                              onChange={(e) =>
                                setChecklist((prev) => ({
                                  ...prev,
                                  passportVisible: e.target.checked,
                                }))
                              }
                            />
                            <span>Machine Passport page shown in the same clip</span>
                          </label>
                          <label
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: 8,
                              cursor: "pointer",
                            }}
                          >
                            <input
                              type="checkbox"
                              checked={checklist.sameXHandle}
                              onChange={(e) =>
                                setChecklist((prev) => ({ ...prev, sameXHandle: e.target.checked }))
                              }
                            />
                            <span>
                              Video posted from matching X handle ({actionTarget.xHandle})
                            </span>
                          </label>
                          <label
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: 8,
                              cursor: "pointer",
                            }}
                          >
                            <input
                              type="checkbox"
                              checked={checklist.authenticVideo}
                              onChange={(e) =>
                                setChecklist((prev) => ({
                                  ...prev,
                                  authenticVideo: e.target.checked,
                                }))
                              }
                            />
                            <span>
                              Video is authentic (not taken from external internet source)
                            </span>
                          </label>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {actionType === "reject" && (
                  <div style={{ marginBottom: 20 }}>
                    <label
                      htmlFor="rejectionReason"
                      className="cap"
                      style={{ display: "block", marginBottom: 6 }}
                    >
                      Rejection Reason (Required)
                    </label>
                    <textarea
                      id="rejectionReason"
                      rows={3}
                      value={actionReason}
                      onChange={(e) => setActionReason(e.target.value)}
                      placeholder="e.g. Video did not show passport page, registered before campaign open, etc."
                      style={{
                        width: "100%",
                        fontSize: "12px",
                        background: "var(--bg)",
                        color: "var(--ink)",
                        border: "1px solid var(--ln)",
                        padding: 8,
                      }}
                    />
                  </div>
                )}

                {actionType === "mark_paid" && (
                  <div style={{ marginBottom: 20 }}>
                    <label
                      htmlFor="payoutTxHash"
                      className="cap"
                      style={{ display: "block", marginBottom: 6 }}
                    >
                      Payout Transaction Hash on Robinhood Chain (Required)
                    </label>
                    <input
                      id="payoutTxHash"
                      type="text"
                      value={actionTxHash}
                      onChange={(e) => setActionTxHash(e.target.value)}
                      placeholder="0x..."
                      style={{
                        width: "100%",
                        fontFamily: "var(--m)",
                        fontSize: "12px",
                        padding: 8,
                      }}
                    />
                  </div>
                )}

                <div style={{ display: "flex", gap: 12, justifyContent: "flex-end" }}>
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={() => {
                      setActionTarget(null);
                      setActionType(null);
                    }}
                    disabled={submittingAction}
                  >
                    CANCEL
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={handleExecuteAction}
                    disabled={
                      submittingAction ||
                      (actionType === "approve" &&
                        actionTarget.tier === "real_machine" &&
                        !(
                          checklist.physicalMachine &&
                          checklist.machineIdVisible &&
                          checklist.passportVisible &&
                          checklist.sameXHandle &&
                          checklist.authenticVideo
                        ))
                    }
                    style={{
                      background:
                        actionType === "approve"
                          ? "var(--ok)"
                          : actionType === "mark_paid"
                            ? "#4DA3FF"
                            : "var(--bad)",
                      borderColor:
                        actionType === "approve"
                          ? "var(--ok)"
                          : actionType === "mark_paid"
                            ? "#4DA3FF"
                            : "var(--bad)",
                      color: "#000",
                      opacity:
                        actionType === "approve" &&
                        actionTarget.tier === "real_machine" &&
                        !(
                          checklist.physicalMachine &&
                          checklist.machineIdVisible &&
                          checklist.passportVisible &&
                          checklist.sameXHandle &&
                          checklist.authenticVideo
                        )
                          ? 0.5
                          : 1,
                    }}
                  >
                    {submittingAction ? "PROCESSING..." : `CONFIRM ${actionType.toUpperCase()}`}
                  </button>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
