"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import Link from "next/link";
import { useAccount } from "wagmi";
import { useWallet } from "@/providers/WalletContext";
import { getAuthHeaders } from "@/lib/api";
import { PARTNER_HARDWARE_ONLY_ITEM, PARTNER_REVIEW_ITEMS } from "@heph/shared";

interface AdminPartnerSubmission {
  id: number;
  submission_number: string;
  project_name: string;
  category: string;
  hardware_or_simulator: string;
  machine_id: string;
  tx_hash_freeze: string;
  tx_hash_unfreeze: string;
  tx_hash_payment_pre: string;
  tx_hash_payment_post: string;
  video_url: string;
  payout_wallet: string;
  contact: string;
  show_public: boolean;
  temp_code: string;
  status:
    | "received"
    | "auto_checks_passed"
    | "auto_checks_failed"
    | "in_review"
    | "accepted"
    | "rejected"
    | "paid";
  auto_check_passed: boolean;
  auto_check_details?: Record<string, { passed?: boolean; details?: string; timestamp?: number }>;
  rejection_reason?: string;
  review_checklist?: Record<string, { passed: boolean; note?: string }> | null;
  reward_amount_usdg: string;
  payout_tx_hash?: string;
  submitted_at: string;
  reviewed_at?: string;
  paid_at?: string;
}

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001";

export function AdminPartnersView() {
  const { address } = useAccount();
  const { signInWithEthereum } = useWallet();
  const [adminKey, setAdminKey] = useState("");
  const [authenticated, setAuthenticated] = useState(false);
  const [isTeamWallet, setIsTeamWallet] = useState(false);
  const [submissions, setSubmissions] = useState<AdminPartnerSubmission[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [selectedCategory, setSelectedCategory] = useState("all");
  const [selectedStatus, setSelectedStatus] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");

  // Review & Action Modals
  const [selectedSubmission, setSelectedSubmission] = useState<AdminPartnerSubmission | null>(null);
  const [reviewAction, setReviewAction] = useState<"accept" | "reject" | "pay" | null>(null);
  const [rejectionReason, setRejectionReason] = useState("");
  const [rewardCategory, setRewardCategory] = useState<"hardware" | "simulation">("hardware");
  const [payoutTxHash, setPayoutTxHash] = useState("");
  const [modalError, setModalError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);

  // Manual Review Checklist state, kept with the entry when it is accepted or rejected
  const [checklist, setChecklist] = useState<Record<string, { passed: boolean; note?: string }>>(
    {},
  );
  const status = selectedSubmission?.status ?? "";
  const canAccept = status === "auto_checks_passed" || status === "in_review";
  const canReject = canAccept || status === "auto_checks_failed" || status === "accepted";
  const required = PARTNER_REVIEW_ITEMS.filter(
    (item) => rewardCategory === "hardware" || item.key !== PARTNER_HARDWARE_ONLY_ITEM,
  );
  const checklistComplete = required.every((item) => checklist[item.key]?.passed);
  // A reviewer who used the checklist explains every item that failed.
  const failedWithoutNote =
    Object.values(checklist).some((item) => item.passed) &&
    required.some((item) => !checklist[item.key]?.passed && !checklist[item.key]?.note?.trim());

  // Check Team Wallet Authentication
  const checkTeamWallet = useCallback(async () => {
    if (!address) {
      setIsTeamWallet(false);
      return;
    }
    try {
      const res = await fetch(`${API_BASE}/v1/partners/admin/is-team-wallet?address=${address}`);
      const json = await res.json();
      // Being on the team list is only a hint; access still needs a signature.
      setIsTeamWallet(Boolean(json.ok && json.isTeam));
    } catch {
      // offline fallback
    }
  }, [address]);

  useEffect(() => {
    checkTeamWallet();
  }, [checkTeamWallet]);

  // Fetch Admin Submissions
  const fetchSubmissions = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const headers: Record<string, string> = { ...getAuthHeaders() };
      if (adminKey) headers["x-admin-key"] = adminKey;

      const res = await fetch(`${API_BASE}/v1/partners/admin/submissions`, {
        headers,
        credentials: "include",
      });
      const json = await res.json();
      if (json.ok) {
        setSubmissions(json.data);
        setAuthenticated(true);
      } else {
        setError(json.error || "Authentication failed.");
      }
    } catch {
      setError("Failed to connect to backend server.");
    } finally {
      setLoading(false);
    }
  }, [adminKey]);

  useEffect(() => {
    if (authenticated) {
      fetchSubmissions();
    }
  }, [authenticated, fetchSubmissions]);

  // Handle Review Action (Accept / Reject)
  const handleReviewSubmit = async () => {
    if (!selectedSubmission) return;
    setActionLoading(true);
    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        ...getAuthHeaders(),
      };
      if (adminKey) headers["x-admin-key"] = adminKey;

      const res = await fetch(`${API_BASE}/v1/partners/admin/review`, {
        method: "POST",
        headers,
        credentials: "include",
        body: JSON.stringify({
          id: selectedSubmission.id,
          action: reviewAction,
          rejectionReason,
          rewardCategory,
          // Once the checklist is used, every item is sent, ticked or not.
          checklist: Object.keys(checklist).length
            ? Object.fromEntries(
                required.map((item) => [item.key, checklist[item.key] ?? { passed: false }]),
              )
            : undefined,
        }),
      });

      const json = await res.json();
      if (json.ok) {
        setReviewAction(null);
        setSelectedSubmission(null);
        setModalError(null);
        fetchSubmissions();
      } else {
        setModalError(json.error || "Action failed.");
      }
    } catch {
      setModalError("Network error.");
    } finally {
      setActionLoading(false);
    }
  };

  // Handle Mark Paid Action
  const handlePaySubmit = async () => {
    if (!selectedSubmission) return;
    setActionLoading(true);
    setModalError(null);
    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        ...getAuthHeaders(),
      };
      if (adminKey) headers["x-admin-key"] = adminKey;

      const res = await fetch(`${API_BASE}/v1/partners/admin/pay`, {
        method: "POST",
        headers,
        credentials: "include",
        body: JSON.stringify({
          id: selectedSubmission.id,
          payoutTxHash,
        }),
      });

      const json = await res.json();
      if (json.ok) {
        setReviewAction(null);
        setSelectedSubmission(null);
        setPayoutTxHash("");
        setModalError(null);
        fetchSubmissions();
      } else {
        setModalError(json.error || "Payout recording failed.");
      }
    } catch {
      setModalError("Network error.");
    } finally {
      setActionLoading(false);
    }
  };

  // Handle Delete / Clean Demo Submission Action
  const handleDeleteSubmit = async () => {
    if (!selectedSubmission) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setActionLoading(true);
    setModalError(null);
    try {
      const headers: Record<string, string> = { ...getAuthHeaders() };
      if (adminKey) headers["x-admin-key"] = adminKey;

      const res = await fetch(
        `${API_BASE}/v1/partners/admin/submissions/${selectedSubmission.id}`,
        {
          method: "DELETE",
          headers,
          credentials: "include",
        },
      );

      const json = await res.json();
      if (json.ok) {
        setReviewAction(null);
        setSelectedSubmission(null);
        setConfirmDelete(false);
        setModalError(null);
        fetchSubmissions();
      } else {
        setModalError(json.error || "Delete failed.");
      }
    } catch {
      setModalError("Network error.");
    } finally {
      setActionLoading(false);
    }
  };

  // Filtered Submissions
  const filteredSubmissions = useMemo(() => {
    return submissions.filter((sub) => {
      if (selectedCategory !== "all" && sub.category !== selectedCategory) return false;
      if (selectedStatus !== "all" && sub.status !== selectedStatus) return false;
      if (searchQuery) {
        const q = searchQuery.toLowerCase();
        return (
          sub.submission_number.toLowerCase().includes(q) ||
          sub.project_name.toLowerCase().includes(q) ||
          sub.machine_id.toLowerCase().includes(q) ||
          sub.payout_wallet.toLowerCase().includes(q) ||
          sub.contact.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [submissions, selectedCategory, selectedStatus, searchQuery]);

  return (
    <main className="view on partners-admin min-h-screen text-[var(--ink)] font-sans">
      <div className="wrap page" style={{ maxWidth: 1360, margin: "0 auto", paddingBottom: 80 }}>
        {/* Top Status Strip */}
        <div className="terminal-status-strip hardware-boot stagger-1 mb-8">
          <div className="terminal-status-left">
            <span className="terminal-led active" />
            <span className="cap tracking-wider text-[11px]">
              REVIEW PANEL · INTERNAL TEAM ALLOWLIST
            </span>
          </div>
          <div className="terminal-status-right flex items-center gap-3 font-mono text-xs">
            {isTeamWallet && <span className="badge ok text-[10px]">TEAM ALLOWLISTED</span>}
            <Link href="/partners" className="btn ghost !py-1 !px-2.5 text-xs">
              Public Page ↗
            </Link>
            <button
              type="button"
              onClick={fetchSubmissions}
              disabled={loading}
              className="btn !py-1 !px-2.5 text-xs disabled:opacity-50"
            >
              {loading ? "Loading..." : "Refresh"}
            </button>
          </div>
        </div>

        {/* Page Title */}
        <div className="pb-6 border-b border-[var(--ln)] mb-6">
          <span className="cap text-xs text-[var(--hot)] tracking-widest font-bold">
            COHORT VERIFICATION TELEMETRY // ADMIN AUDIT
          </span>
          <div
            style={{
              fontFamily: "var(--d)",
              fontSize: "28px",
              fontWeight: 800,
              lineHeight: 1.15,
              letterSpacing: "0.02em",
              textTransform: "uppercase",
              color: "var(--ink)",
              marginTop: 4,
            }}
          >
            Testing Partner Submissions
          </div>
        </div>

        <div className="py-2">
          {!authenticated ? (
            /* Authentication Gate - Clean, compact, strictly contained card */
            <div
              className="panel"
              style={{
                maxWidth: 440,
                margin: "40px auto",
                padding: "32px 28px",
                border: "1px solid var(--ln-strong)",
                background: "var(--bg-card)",
                boxSizing: "border-box",
                overflow: "hidden",
              }}
            >
              <div style={{ textAlign: "center", marginBottom: 20 }}>
                <span
                  className="cap"
                  style={{
                    color: "var(--hot)",
                    fontSize: "10px",
                    fontWeight: 700,
                    letterSpacing: "0.08em",
                    display: "block",
                    marginBottom: 6,
                  }}
                >
                  TEAM WALLET // ADMIN AUTH REQUIRED
                </span>
                <div
                  style={{
                    fontFamily: "var(--d)",
                    fontSize: "24px",
                    fontWeight: 800,
                    lineHeight: "1.2",
                    letterSpacing: "0.02em",
                    textTransform: "uppercase",
                    color: "var(--ink)",
                    margin: 0,
                  }}
                >
                  Admin Authentication
                </div>
                <p
                  style={{
                    fontFamily: "var(--m)",
                    fontSize: "11px",
                    color: "var(--dim)",
                    lineHeight: 1.5,
                    marginTop: 10,
                  }}
                >
                  Connect an authorized team wallet (
                  {address
                    ? `Current: ${address.slice(0, 6)}…${address.slice(-4)}`
                    : "No wallet connected"}
                  ) or enter the admin secret key.
                </p>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  fetchSubmissions();
                }}
                style={{ display: "flex", flexDirection: "column", gap: 14 }}
              >
                <div>
                  <label
                    htmlFor="adminKeyInput"
                    className="cap"
                    style={{
                      display: "block",
                      marginBottom: 6,
                      fontSize: "10px",
                      color: "var(--dim)",
                    }}
                  >
                    Admin Secret Key
                  </label>
                  <input
                    id="adminKeyInput"
                    type="password"
                    value={adminKey}
                    onChange={(e) => setAdminKey(e.target.value)}
                    placeholder="Enter secret key..."
                    style={{
                      width: "100%",
                      padding: "10px 12px",
                      background: "var(--bg-input)",
                      border: "1px solid var(--ln)",
                      color: "var(--ink)",
                      fontFamily: "var(--m)",
                      fontSize: "12px",
                      outline: "none",
                      boxSizing: "border-box",
                    }}
                  />
                </div>
                <button
                  type="submit"
                  className="btn"
                  disabled={loading}
                  style={{
                    width: "100%",
                    justifyContent: "center",
                    padding: "10px 16px",
                    fontFamily: "var(--m)",
                    fontSize: "11px",
                    fontWeight: 700,
                    letterSpacing: "0.05em",
                  }}
                >
                  {loading ? "VERIFYING..." : "ENTER DASHBOARD →"}
                </button>
              </form>

              {address && isTeamWallet && (
                <button
                  type="button"
                  className="btn ghost"
                  disabled={loading}
                  onClick={async () => {
                    if (await signInWithEthereum(address)) {
                      await fetchSubmissions();
                    } else {
                      setError("Wallet sign-in was not completed.");
                    }
                  }}
                  style={{ width: "100%", justifyContent: "center", marginTop: 12 }}
                >
                  SIGN IN AS TEAM WALLET →
                </button>
              )}

              {error && (
                <div
                  style={{
                    marginTop: 14,
                    padding: 10,
                    background: "rgba(235, 78, 61, 0.1)",
                    border: "1px solid var(--bad)",
                    color: "var(--bad)",
                    fontFamily: "var(--m)",
                    fontSize: "11px",
                    textAlign: "center",
                  }}
                >
                  {error}
                </div>
              )}
            </div>
          ) : (
            /* Admin Dashboard Content */
            <div className="space-y-6">
              {/* Filter Bar */}
              <div className="panel flex flex-wrap items-center justify-between gap-4 p-4">
                <div className="flex flex-wrap items-center gap-3 text-xs font-mono">
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search project, machine ID, wallet..."
                    className="px-3 py-1.5 bg-[var(--bg-input)] border border-[var(--ln)] focus:border-[var(--hot)] text-[var(--ink)] placeholder:text-[var(--dim)] outline-none w-64"
                  />

                  <select
                    value={selectedCategory}
                    onChange={(e) => setSelectedCategory(e.target.value)}
                    className="px-3 py-1.5 bg-[var(--bg-input)] border border-[var(--ln)] text-[var(--ink)] outline-none"
                  >
                    <option value="all" className="bg-[var(--bg-card)] text-[var(--ink)]">
                      All Categories
                    </option>
                    <option
                      value="robot_hardware"
                      className="bg-[var(--bg-card)] text-[var(--ink)]"
                    >
                      Robot Hardware
                    </option>
                    <option
                      value="robot_simulation"
                      className="bg-[var(--bg-card)] text-[var(--ink)]"
                    >
                      Robot Simulation
                    </option>
                    <option value="drone" className="bg-[var(--bg-card)] text-[var(--ink)]">
                      Drone
                    </option>
                    <option value="ev_charger" className="bg-[var(--bg-card)] text-[var(--ink)]">
                      EV Charger
                    </option>
                    <option
                      value="university_lab"
                      className="bg-[var(--bg-card)] text-[var(--ink)]"
                    >
                      University Lab
                    </option>
                    <option value="other" className="bg-[var(--bg-card)] text-[var(--ink)]">
                      Other
                    </option>
                  </select>

                  <select
                    value={selectedStatus}
                    onChange={(e) => setSelectedStatus(e.target.value)}
                    className="px-3 py-1.5 bg-[var(--bg-input)] border border-[var(--ln)] text-[var(--ink)] outline-none"
                  >
                    <option value="all" className="bg-[var(--bg-card)] text-[var(--ink)]">
                      All Statuses
                    </option>
                    <option value="received" className="bg-[var(--bg-card)] text-[var(--ink)]">
                      Received
                    </option>
                    <option
                      value="auto_checks_passed"
                      className="bg-[var(--bg-card)] text-[var(--ink)]"
                    >
                      Auto-Checks Passed
                    </option>
                    <option
                      value="auto_checks_failed"
                      className="bg-[var(--bg-card)] text-[var(--ink)]"
                    >
                      Auto-Checks Failed
                    </option>
                    <option value="in_review" className="bg-[var(--bg-card)] text-[var(--ink)]">
                      In Review
                    </option>
                    <option value="accepted" className="bg-[var(--bg-card)] text-[var(--ink)]">
                      Accepted
                    </option>
                    <option value="rejected" className="bg-[var(--bg-card)] text-[var(--ink)]">
                      Rejected
                    </option>
                    <option value="paid" className="bg-[var(--bg-card)] text-[var(--ink)]">
                      Paid
                    </option>
                  </select>
                </div>

                <div className="font-mono text-xs text-[var(--dim)]">
                  Showing {filteredSubmissions.length} of {submissions.length} submissions
                </div>
              </div>

              {/* Submissions Table */}
              <div className="panel overflow-x-auto">
                <table className="w-full text-left font-mono text-xs">
                  <thead className="border-b border-[var(--ln)] bg-[var(--bg-panel)] text-[var(--dim)] uppercase">
                    <tr>
                      <th className="p-3">#</th>
                      <th className="p-3">Project & Model</th>
                      <th className="p-3">Category</th>
                      <th className="p-3">Machine ID</th>
                      <th className="p-3">Auto-Check</th>
                      <th className="p-3">Status</th>
                      <th className="p-3">Reward</th>
                      <th className="p-3">Video Proof</th>
                      <th className="p-3">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--ln)]">
                    {filteredSubmissions.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="p-8 text-center text-[var(--dim)]">
                          No submissions found matching criteria.
                        </td>
                      </tr>
                    ) : (
                      filteredSubmissions.map((sub) => (
                        <tr
                          key={sub.id}
                          className="hover:bg-[var(--bg-panel)]/50 transition-colors"
                        >
                          <td className="p-3 text-[var(--hot)] font-bold">
                            {sub.submission_number}
                          </td>
                          <td className="p-3">
                            <div className="text-[var(--ink)] font-bold">{sub.project_name}</div>
                            <div className="text-[11px] text-[var(--dim)]">
                              {sub.hardware_or_simulator}
                            </div>
                          </td>
                          <td className="p-3 text-[var(--mut)]">
                            <span className="badge text-[10px]">{sub.category}</span>
                          </td>
                          <td className="p-3 text-[var(--dim)]">
                            <Link
                              href={`/passport/${sub.machine_id}`}
                              target="_blank"
                              className="hover:underline hover:text-[var(--hot)]"
                            >
                              {sub.machine_id.slice(0, 8)}…{sub.machine_id.slice(-6)}
                            </Link>
                          </td>
                          <td className="p-3">
                            {sub.auto_check_passed ? (
                              <span className="badge ok text-[10px]">✓ PASSED</span>
                            ) : (
                              <span className="badge bad text-[10px]">✗ FAILED</span>
                            )}
                          </td>
                          <td className="p-3 uppercase">
                            <span
                              className={`badge ${
                                sub.status === "paid"
                                  ? "ok"
                                  : sub.status === "accepted"
                                    ? "warn"
                                    : sub.status === "rejected"
                                      ? "bad"
                                      : ""
                              } text-[10px] font-bold`}
                            >
                              {sub.status.replace(/_/g, " ")}
                            </span>
                          </td>
                          <td className="p-3 text-[var(--ink)] font-bold">
                            {sub.reward_amount_usdg} USDG
                          </td>
                          <td className="p-3">
                            <a
                              href={sub.video_url}
                              target="_blank"
                              rel="noreferrer"
                              className="btn ghost !py-1 !px-2 text-[10px] text-[var(--hot)] font-bold hover:underline"
                            >
                              WATCH VIDEO ↗
                            </a>
                          </td>
                          <td className="p-3">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedSubmission(sub);
                                setChecklist(sub.review_checklist ?? {});
                                setReviewAction(null);
                                setModalError(null);
                                setConfirmDelete(false);
                                setRejectionReason(sub.rejection_reason || "");
                                setRewardCategory(
                                  sub.category === "robot_hardware" ? "hardware" : "simulation",
                                );
                              }}
                              className="btn !py-1 !px-2.5 text-[11px] font-mono"
                            >
                              Audit Entry ↗
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* REVIEW / AUDIT MODAL - Standard, Clean, Well-Spaced Dialog */}
        {selectedSubmission && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center"
            style={{
              background: "rgba(0, 0, 0, 0.55)",
              padding: "40px 16px",
              overflowY: "auto",
            }}
            onClick={(e) => {
              if (e.target === e.currentTarget) setSelectedSubmission(null);
            }}
          >
            <div
              style={{
                width: "100%",
                maxWidth: "560px",
                background: "var(--bg-card)",
                border: "1px solid var(--ln-strong)",
                boxShadow: "0 16px 48px rgba(0, 0, 0, 0.7)",
                maxHeight: "82vh",
                overflowY: "auto",
                padding: "24px",
                boxSizing: "border-box",
                display: "flex",
                flexDirection: "column",
                gap: "16px",
                borderRadius: "4px",
                margin: "auto",
              }}
            >
              {/* Modal Header */}
              <div
                style={{
                  display: "flex",
                  alignItems: "flex-start",
                  justifyContent: "space-between",
                  borderBottom: "1px solid var(--ln)",
                  paddingBottom: "14px",
                }}
              >
                <div>
                  <span
                    className="cap"
                    style={{
                      fontFamily: "var(--m)",
                      fontSize: "10px",
                      color: "var(--hot)",
                      fontWeight: 700,
                      letterSpacing: "0.08em",
                      display: "block",
                    }}
                  >
                    SUBMISSION AUDIT // {selectedSubmission.submission_number}
                  </span>
                  <div
                    style={{
                      fontFamily: "var(--d)",
                      fontSize: "22px",
                      fontWeight: 800,
                      lineHeight: "1.2",
                      letterSpacing: "0.02em",
                      textTransform: "uppercase",
                      color: "var(--ink)",
                      marginTop: "4px",
                    }}
                  >
                    {selectedSubmission.project_name}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedSubmission(null);
                    setModalError(null);
                    setConfirmDelete(false);
                  }}
                  style={{
                    background: "transparent",
                    border: "1px solid var(--ln)",
                    color: "var(--dim)",
                    padding: "4px 8px",
                    fontSize: "11px",
                    fontFamily: "var(--m)",
                    cursor: "pointer",
                    borderRadius: "2px",
                  }}
                >
                  ✕ ESC
                </button>
              </div>

              {modalError && (
                <div
                  style={{
                    color: "var(--hot)",
                    fontSize: "12px",
                    padding: "8px 12px",
                    border: "1px solid var(--hot)",
                    background: "rgba(255, 90, 31, 0.08)",
                    fontFamily: "var(--m)",
                  }}
                >
                  {modalError}
                </div>
              )}

              {/* Video Proof Section - Clean English metadata without iframe */}
              <div
                style={{
                  border: "1px solid var(--ln)",
                  background: "var(--bg-panel)",
                  padding: "14px",
                  display: "flex",
                  flexDirection: "column",
                  gap: "10px",
                  fontSize: "12px",
                  fontFamily: "var(--m)",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    flexWrap: "wrap",
                    gap: 8,
                  }}
                >
                  <span
                    style={{ color: "var(--dim)", textTransform: "uppercase", fontSize: "10px" }}
                  >
                    VIDEO PROOF URL:
                  </span>
                  <a
                    href={selectedSubmission.video_url}
                    target="_blank"
                    rel="noreferrer"
                    style={{
                      fontSize: "11px",
                      fontFamily: "var(--m)",
                      fontWeight: 700,
                      color: "var(--hot)",
                      textDecoration: "underline",
                      cursor: "pointer",
                    }}
                  >
                    OPEN VIDEO IN NEW TAB ↗
                  </a>
                </div>

                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 12,
                    paddingTop: 4,
                  }}
                >
                  <span style={{ color: "var(--dim)", fontSize: "11px" }}>Recording Code:</span>
                  <span
                    style={{
                      color: "var(--ink)",
                      fontWeight: 700,
                      letterSpacing: "0.05em",
                      fontSize: "11px",
                    }}
                  >
                    {selectedSubmission.temp_code}
                  </span>
                </div>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 12,
                  }}
                >
                  <span style={{ color: "var(--dim)", fontSize: "11px" }}>Hardware Profile:</span>
                  <span style={{ color: "var(--ink)", fontSize: "11px" }}>
                    {selectedSubmission.hardware_or_simulator}
                  </span>
                </div>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 12,
                  }}
                >
                  <span style={{ color: "var(--dim)", fontSize: "11px" }}>Payout Wallet:</span>
                  <span style={{ color: "var(--mut)", fontSize: "11px" }}>
                    {selectedSubmission.payout_wallet}
                  </span>
                </div>
              </div>

              {/* Auto Check Details - Clean 2-column grid */}
              <div
                style={{
                  border: "1px solid var(--ln)",
                  background: "var(--bg-panel)",
                  padding: "12px 14px",
                }}
              >
                <div
                  className="cap"
                  style={{
                    fontSize: "10px",
                    color: "var(--hot)",
                    fontWeight: 700,
                    marginBottom: 8,
                  }}
                >
                  ON-CHAIN AUTO-CHECKS (STEP 1–6)
                </div>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr 1fr",
                    gap: "6px",
                    fontSize: "11px",
                    fontFamily: "var(--m)",
                  }}
                >
                  {selectedSubmission.auto_check_details &&
                    Object.entries(selectedSubmission.auto_check_details).map(([key, val]) => {
                      if (key === "overallPassed" || typeof val !== "object" || val === null)
                        return null;
                      const item = val as { passed?: boolean; details?: string };
                      return (
                        <div
                          key={key}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 6,
                            padding: "4px 8px",
                            background: "var(--bg-card)",
                            border: "1px solid var(--ln)",
                          }}
                        >
                          <span style={{ color: item.passed ? "var(--ok)" : "var(--bad)" }}>
                            {item.passed ? "✓" : "✗"}
                          </span>
                          <span
                            style={{
                              color: item.passed ? "var(--ok)" : "var(--bad)",
                              textTransform: "uppercase",
                              fontSize: "10px",
                            }}
                          >
                            {key.replace(/Valid|Registered/, "")}: {item.passed ? "PASS" : "FAIL"}
                          </span>
                        </div>
                      );
                    })}
                </div>
              </div>

              {/* Reviewer Manual Video Checklist */}
              <div
                style={{
                  border: "1px solid var(--ln)",
                  background: "var(--bg-panel)",
                  padding: "12px 14px",
                }}
              >
                <div
                  className="cap"
                  style={{
                    fontSize: "10px",
                    color: "var(--hot)",
                    fontWeight: 700,
                    marginBottom: 8,
                  }}
                >
                  HUMAN REVIEW CHECKLIST (ONE TAKE VERIFICATION)
                </div>
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: 6,
                    fontSize: "11px",
                    fontFamily: "var(--m)",
                  }}
                >
                  {PARTNER_REVIEW_ITEMS.map(({ key, label }) => (
                    <div key={key} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                      <label
                        style={{
                          display: "flex",
                          alignItems: "flex-start",
                          gap: 8,
                          cursor: "pointer",
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={checklist[key]?.passed ?? false}
                          onChange={(e) =>
                            setChecklist({
                              ...checklist,
                              [key]: { ...checklist[key], passed: e.target.checked },
                            })
                          }
                          style={{ marginTop: 2, accentColor: "var(--hot)" }}
                        />
                        <span style={{ color: "var(--ink)", lineHeight: 1.4 }}>{label}</span>
                      </label>
                      {reviewAction === "reject" && !checklist[key]?.passed && (
                        <input
                          type="text"
                          aria-label={`Why it failed: ${label}`}
                          placeholder="Why did this item fail?"
                          maxLength={300}
                          value={checklist[key]?.note ?? ""}
                          onChange={(e) =>
                            setChecklist({
                              ...checklist,
                              [key]: { passed: false, note: e.target.value },
                            })
                          }
                          style={{
                            marginLeft: 22,
                            padding: "6px 8px",
                            background: "var(--bg-input)",
                            border: "1px solid var(--ln)",
                            color: "var(--ink)",
                            fontFamily: "var(--m)",
                            fontSize: "11px",
                          }}
                        />
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Actions Section */}
              <div
                style={{
                  borderTop: "1px solid var(--ln)",
                  paddingTop: "14px",
                  display: "flex",
                  flexDirection: "column",
                  gap: 12,
                }}
              >
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    gap: 10,
                  }}
                >
                  <button
                    type="button"
                    onClick={() => setReviewAction("accept")}
                    disabled={!canAccept}
                    style={{
                      padding: "8px 16px",
                      fontSize: "12px",
                      fontFamily: "var(--m)",
                      fontWeight: 800,
                      letterSpacing: "0.04em",
                      background: reviewAction === "accept" ? "#15803d" : "#16a34a",
                      border: "2px solid #22c55e",
                      color: "#ffffff",
                      cursor: "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 6,
                      boxShadow:
                        reviewAction === "accept" ? "0 0 12px rgba(34, 197, 94, 0.7)" : "none",
                    }}
                  >
                    ✓ ACCEPT
                  </button>
                  <button
                    type="button"
                    onClick={() => setReviewAction("reject")}
                    disabled={!canReject}
                    style={{
                      padding: "8px 16px",
                      fontSize: "12px",
                      fontFamily: "var(--m)",
                      fontWeight: 800,
                      letterSpacing: "0.04em",
                      background: reviewAction === "reject" ? "#b91c1c" : "#dc2626",
                      border: "2px solid #ef4444",
                      color: "#ffffff",
                      cursor: "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 6,
                      boxShadow:
                        reviewAction === "reject" ? "0 0 12px rgba(239, 68, 68, 0.7)" : "none",
                    }}
                  >
                    ✗ REJECT
                  </button>
                  <button
                    type="button"
                    onClick={() => setReviewAction("pay")}
                    disabled={status !== "accepted"}
                    style={{
                      padding: "8px 16px",
                      fontSize: "12px",
                      fontFamily: "var(--m)",
                      fontWeight: 800,
                      letterSpacing: "0.04em",
                      background: reviewAction === "pay" ? "#e04e17" : "#ff5a1f",
                      border: "2px solid #ff7b47",
                      color: "#050505",
                      cursor: "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 6,
                      boxShadow:
                        reviewAction === "pay" ? "0 0 12px rgba(255, 90, 31, 0.7)" : "none",
                    }}
                  >
                    $ RECORD PAYOUT
                  </button>

                  <button
                    type="button"
                    onClick={handleDeleteSubmit}
                    disabled={actionLoading || status === "paid"}
                    style={{
                      marginLeft: "auto",
                      padding: "8px 14px",
                      fontSize: "11px",
                      fontFamily: "var(--m)",
                      fontWeight: 700,
                      background: confirmDelete ? "rgba(255, 90, 31, 0.2)" : "#1e1c1a",
                      border: confirmDelete ? "1px solid var(--hot)" : "1px solid #525252",
                      color: confirmDelete ? "var(--hot)" : "#e5e5e5",
                      cursor: "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 6,
                    }}
                    title="Permanently remove demo/test submission"
                  >
                    {confirmDelete ? "⚠️ CONFIRM DELETE (CLICK AGAIN)" : "🗑 DELETE ENTRY"}
                  </button>
                </div>

                {reviewAction === "accept" && (
                  <div
                    style={{
                      padding: 12,
                      border: "1px solid var(--ok)",
                      background: "rgba(38, 166, 91, 0.08)",
                      display: "flex",
                      flexDirection: "column",
                      gap: 10,
                      fontSize: "11px",
                      fontFamily: "var(--m)",
                    }}
                  >
                    <div>Confirm Reward Tier:</div>
                    <div style={{ display: "flex", gap: 16 }}>
                      <label
                        style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}
                      >
                        <input
                          type="radio"
                          name="reward"
                          checked={rewardCategory === "hardware"}
                          onChange={() => setRewardCategory("hardware")}
                          style={{ accentColor: "var(--ok)" }}
                        />
                        <span>Hardware (100 USDG)</span>
                      </label>
                      <label
                        style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}
                      >
                        <input
                          type="radio"
                          name="reward"
                          checked={rewardCategory === "simulation"}
                          onChange={() => setRewardCategory("simulation")}
                          style={{ accentColor: "var(--ok)" }}
                        />
                        <span>Simulation (25 USDG)</span>
                      </label>
                    </div>
                    <button
                      type="button"
                      onClick={handleReviewSubmit}
                      disabled={actionLoading || !checklistComplete}
                      style={{
                        alignSelf: "flex-start",
                        padding: "8px 16px",
                        fontSize: "11px",
                        fontFamily: "var(--m)",
                        fontWeight: 800,
                        background: "#16a34a",
                        color: "#ffffff",
                        border: "1px solid #22c55e",
                        cursor: "pointer",
                      }}
                    >
                      {actionLoading ? "Processing..." : "CONFIRM ACCEPTANCE"}
                    </button>
                  </div>
                )}

                {reviewAction === "reject" && (
                  <div
                    style={{
                      padding: 12,
                      border: "1px solid var(--bad)",
                      background: "rgba(235, 78, 61, 0.08)",
                      display: "flex",
                      flexDirection: "column",
                      gap: 8,
                      fontSize: "11px",
                      fontFamily: "var(--m)",
                    }}
                  >
                    <label style={{ color: "var(--bad)" }}>Mandatory Rejection Reason:</label>
                    <textarea
                      rows={2}
                      required
                      value={rejectionReason}
                      onChange={(e) => setRejectionReason(e.target.value)}
                      placeholder="e.g. Video has jump cut at 01:23, or machine did not stop when frozen."
                      style={{
                        width: "100%",
                        padding: "8px",
                        background: "var(--bg-input)",
                        border: "1px solid var(--bad)",
                        color: "var(--ink)",
                        fontFamily: "var(--m)",
                        fontSize: "11px",
                        boxSizing: "border-box",
                      }}
                    />
                    <button
                      type="button"
                      onClick={handleReviewSubmit}
                      disabled={actionLoading || !rejectionReason.trim() || failedWithoutNote}
                      style={{
                        alignSelf: "flex-start",
                        padding: "8px 16px",
                        fontSize: "11px",
                        fontFamily: "var(--m)",
                        fontWeight: 800,
                        background: "#dc2626",
                        color: "#ffffff",
                        border: "1px solid #ef4444",
                        cursor: "pointer",
                      }}
                    >
                      {actionLoading ? "Processing..." : "CONFIRM REJECTION"}
                    </button>
                  </div>
                )}

                {reviewAction === "pay" && (
                  <div
                    style={{
                      padding: 12,
                      border: "1px solid var(--hot)",
                      background: "rgba(255, 90, 31, 0.06)",
                      display: "flex",
                      flexDirection: "column",
                      gap: 8,
                      fontSize: "11px",
                      fontFamily: "var(--m)",
                    }}
                  >
                    <label style={{ color: "var(--hot)" }}>
                      Payout Transaction Hash (Robinhood Chain 4663):
                    </label>
                    <input
                      type="text"
                      required
                      value={payoutTxHash}
                      onChange={(e) => setPayoutTxHash(e.target.value)}
                      placeholder="0x..."
                      style={{
                        width: "100%",
                        padding: "8px",
                        background: "var(--bg-input)",
                        border: "1px solid var(--ln)",
                        color: "var(--ink)",
                        fontFamily: "var(--m)",
                        fontSize: "11px",
                        boxSizing: "border-box",
                      }}
                    />
                    <button
                      type="button"
                      onClick={handlePaySubmit}
                      disabled={actionLoading || !payoutTxHash.trim()}
                      style={{
                        alignSelf: "flex-start",
                        padding: "8px 16px",
                        fontSize: "11px",
                        fontFamily: "var(--m)",
                        fontWeight: 800,
                        background: "#ff5a1f",
                        color: "#050505",
                        border: "1px solid #ff7843",
                        cursor: "pointer",
                      }}
                    >
                      {actionLoading ? "Recording..." : "CONFIRM MARK PAID"}
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}

export default AdminPartnersView;
