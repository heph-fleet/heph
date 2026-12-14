"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useAccount } from "wagmi";
import { useWallet } from "@/providers/WalletContext";
import { getAuthHeaders, logoutAuth, API_BASE_URL } from "@/lib/api";

interface BazaarApplication {
  id: string;
  createdAt: string;
  projectName: string;
  website: string;
  xHandle: string;
  contact: string;
  service: string;
  price: string;
  payAddress: string;
  payMode: "TOPUP_CONTRACT" | "DIRECT_PER_ITEM";
  smartAccountTransfer: boolean;
  erc1271: boolean;
  stopKeyApi: boolean;
}

export function AdminBazaarView() {
  const { address, isConnected } = useAccount();
  const { signInWithEthereum } = useWallet();
  const [adminKey, setAdminKey] = useState<string>("");
  const [authenticated, setAuthenticated] = useState<boolean>(false);
  const [authMethod, setAuthMethod] = useState<"key" | "wallet" | null>(null);
  const [authenticatedWallet, setAuthenticatedWallet] = useState<string | null>(null);
  const [isTeamWallet, setIsTeamWallet] = useState<boolean>(false);
  const [applications, setApplications] = useState<BazaarApplication[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [payModeFilter, setPayModeFilter] = useState<string>("all");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [detailTarget, setDetailTarget] = useState<BazaarApplication | null>(null);

  useEffect(() => {
    if (!address || !isConnected) {
      setIsTeamWallet(false);
      return;
    }
    let active = true;
    fetch(`${API_BASE_URL}/v1/campaign/admin/is-team-wallet?address=${address.toLowerCase()}`)
      .then((res) => res.json())
      .then((data) => {
        if (active) setIsTeamWallet(Boolean(data.ok && data.isTeam));
      })
      .catch(() => {
        if (active) setIsTeamWallet(false);
      });
    return () => {
      active = false;
    };
  }, [address, isConnected]);

  useEffect(() => {
    if (authenticated && authMethod === "wallet") {
      if (!isConnected || !address || address.toLowerCase() !== authenticatedWallet) {
        setAuthenticated(false);
        setAuthMethod(null);
        setAuthenticatedWallet(null);
        setApplications([]);
        setError("Team wallet disconnected or switched. Please authenticate again.");
      }
    }
  }, [authenticated, authMethod, isConnected, address, authenticatedWallet]);

  const handleLogout = () => {
    if (authMethod === "wallet") void logoutAuth();
    setAuthenticated(false);
    setAuthMethod(null);
    setAuthenticatedWallet(null);
    setApplications([]);
    if (typeof window !== "undefined") {
      localStorage.removeItem("heph_admin_key");
    }
  };

  const fetchApplications = useCallback(
    async (auth?: string | { key?: string; wallet?: string }) => {
      setLoading(true);
      setError(null);
      try {
        const key = typeof auth === "string" ? auth : auth?.key;
        const wallet = typeof auth === "string" ? undefined : auth?.wallet;

        const headers: Record<string, string> = { ...getAuthHeaders() };
        if (key) headers["x-admin-key"] = key;

        const res = await fetch(`${API_BASE_URL}/v1/bazaar/applications`, {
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
          throw new Error(`Failed to load applications (HTTP ${res.status})`);
        }

        const json = await res.json();
        if (json.ok) {
          setApplications(json.data || []);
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
          throw new Error(json.error || "Failed to load applications");
        }
      } catch (err: unknown) {
        let msg = err instanceof Error ? err.message : "Failed to authenticate";
        if (msg.includes("Failed to fetch") || msg.includes("NetworkError")) {
          msg = `Cannot connect to backend API at ${API_BASE_URL}. Make sure the backend server is running (bun run dev:backend).`;
        }
        setError(msg);
        setAuthenticated(false);
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (typeof window !== "undefined") {
      const stored = localStorage.getItem("heph_admin_key");
      if (stored) {
        setAdminKey(stored);
        fetchApplications({ key: stored });
      }
    }
  }, [fetchApplications]);

  const handleLogin = (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminKey.trim()) return;
    fetchApplications({ key: adminKey.trim() });
  };

  const handleCopy = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const metrics = useMemo(() => {
    const total = applications.length;
    const topupContract = applications.filter((a) => a.payMode === "TOPUP_CONTRACT").length;
    const directPerItem = applications.filter((a) => a.payMode === "DIRECT_PER_ITEM").length;
    const smartAccountReady = applications.filter((a) => a.smartAccountTransfer).length;
    return { total, topupContract, directPerItem, smartAccountReady };
  }, [applications]);

  const filteredApplications = useMemo(() => {
    return applications.filter((item) => {
      if (payModeFilter !== "all" && item.payMode !== payModeFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const match =
          item.projectName.toLowerCase().includes(q) ||
          item.website.toLowerCase().includes(q) ||
          item.xHandle.toLowerCase().includes(q) ||
          item.contact.toLowerCase().includes(q) ||
          item.payAddress.toLowerCase().includes(q);
        if (!match) return false;
      }
      return true;
    });
  }, [applications, payModeFilter, searchQuery]);

  const handleExportCsv = () => {
    const headers = [
      "Submitted At (UTC)",
      "Project Name",
      "Website",
      "X Handle",
      "Contact",
      "Service",
      "Price",
      "Pay Address",
      "Pay Mode",
      "Smart Account Transfer",
      "ERC-1271",
      "Stop Key API",
    ];

    const rows = filteredApplications.map((a) => [
      `"${a.createdAt}"`,
      `"${a.projectName.replace(/"/g, '""')}"`,
      `"${a.website}"`,
      `"${a.xHandle}"`,
      `"${a.contact.replace(/"/g, '""')}"`,
      `"${a.service.replace(/"/g, '""')}"`,
      `"${a.price.replace(/"/g, '""')}"`,
      `"${a.payAddress}"`,
      a.payMode,
      a.smartAccountTransfer ? "yes" : "no",
      a.erc1271 ? "yes" : "no",
      a.stopKeyApi ? "yes" : "no",
    ]);

    const csvContent =
      "data:text/csv;charset=utf-8," +
      [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");

    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute(
      "download",
      `heph-bazaar-applications-${new Date().toISOString().slice(0, 10)}.csv`,
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div style={{ maxWidth: 1280, margin: "0 auto", padding: "40px 20px" }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: 24,
          flexWrap: "wrap",
          gap: 12,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <Link
            href="/bazaar"
            className="btn btn-outline"
            style={{ fontSize: "11px", padding: "4px 10px" }}
          >
            ← BACK TO BAZAAR
          </Link>
          <span className="cap" style={{ letterSpacing: "0.08em" }}>
            INTERNAL OPERATOR // BAZAAR APPLICATIONS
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
          Bazaar Vendor <span className="hot">Applications</span>
        </h1>
        <p className="lead" style={{ margin: 0, fontSize: "14px" }}>
          Everyone who applied to list a service on the Bazaar. Reaches the team only — nothing here
          is public until a vendor is added to shared/bazaar.ts.
        </p>
      </div>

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
                    await fetchApplications({ wallet: address.toLowerCase() });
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
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
              gap: 16,
              marginBottom: 32,
            }}
          >
            <div className="panel" style={{ padding: 16 }}>
              <span className="cap">TOTAL APPLICATIONS</span>
              <strong style={{ font: "800 28px var(--display)", display: "block", marginTop: 4 }}>
                {metrics.total}
              </strong>
            </div>
            <div className="panel" style={{ padding: 16 }}>
              <span className="cap">TOP-UP CONTRACT</span>
              <strong style={{ font: "800 28px var(--display)", display: "block", marginTop: 4 }}>
                {metrics.topupContract}
              </strong>
            </div>
            <div className="panel" style={{ padding: 16 }}>
              <span className="cap">DIRECT PER-ITEM</span>
              <strong style={{ font: "800 28px var(--display)", display: "block", marginTop: 4 }}>
                {metrics.directPerItem}
              </strong>
            </div>
            <div className="panel" style={{ padding: 16, borderColor: "var(--ok)" }}>
              <span className="cap" style={{ color: "var(--ok)" }}>
                SMART ACCOUNT READY
              </span>
              <strong
                style={{
                  font: "800 28px var(--display)",
                  color: "var(--ok)",
                  display: "block",
                  marginTop: 4,
                }}
              >
                {metrics.smartAccountReady}
              </strong>
            </div>
          </div>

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
                placeholder="Search project, website, handle, contact, address..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                style={{ minWidth: 280, fontSize: "12px", padding: "6px 12px" }}
              />

              <select
                aria-label="Filter by pay mode"
                value={payModeFilter}
                onChange={(e) => setPayModeFilter(e.target.value)}
                style={{
                  background: "var(--bg)",
                  color: "var(--ink)",
                  border: "1px solid var(--ln)",
                  padding: "6px 10px",
                  fontSize: "12px",
                }}
              >
                <option value="all">All Pay Modes</option>
                <option value="TOPUP_CONTRACT">Top-up Contract</option>
                <option value="DIRECT_PER_ITEM">Direct Per-Item</option>
              </select>
            </div>

            <div style={{ display: "flex", gap: 10 }}>
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => fetchApplications(adminKey)}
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
                ↓ EXPORT CSV ({filteredApplications.length})
              </button>
            </div>
          </div>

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
                  <th style={{ padding: "12px 14px", fontFamily: "var(--m)" }}>SUBMITTED</th>
                  <th style={{ padding: "12px 14px", fontFamily: "var(--m)" }}>PROJECT</th>
                  <th style={{ padding: "12px 14px", fontFamily: "var(--m)" }}>SERVICE / PRICE</th>
                  <th style={{ padding: "12px 14px", fontFamily: "var(--m)" }}>CONTACT</th>
                  <th style={{ padding: "12px 14px", fontFamily: "var(--m)" }}>PAY ADDRESS</th>
                  <th style={{ padding: "12px 14px", fontFamily: "var(--m)" }}>MODE / READINESS</th>
                  <th style={{ padding: "12px 14px", fontFamily: "var(--m)", textAlign: "right" }}>
                    ACTIONS
                  </th>
                </tr>
              </thead>
              <tbody>
                {filteredApplications.length === 0 ? (
                  <tr>
                    <td
                      colSpan={7}
                      style={{ padding: 32, textAlign: "center", color: "var(--dim)" }}
                    >
                      No applications found matching criteria.
                    </td>
                  </tr>
                ) : (
                  filteredApplications.map((a) => (
                    <tr key={a.id} style={{ borderBottom: "1px solid var(--ln)" }}>
                      <td
                        style={{
                          padding: "12px 14px",
                          fontFamily: "var(--m)",
                          fontSize: "11px",
                          color: "var(--mut)",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {new Date(a.createdAt).toISOString().slice(0, 16).replace("T", " ")}
                      </td>

                      <td style={{ padding: "12px 14px" }}>
                        <div style={{ fontWeight: 700 }}>{a.projectName}</div>
                        <a
                          href={a.website}
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{ color: "var(--hot)", fontSize: "11px", textDecoration: "none" }}
                        >
                          {a.website} ↗
                        </a>
                        {a.xHandle && (
                          <div style={{ color: "var(--dim)", fontSize: "11px" }}>{a.xHandle}</div>
                        )}
                      </td>

                      <td style={{ padding: "12px 14px", maxWidth: 320 }}>
                        <div style={{ color: "var(--ink)", marginBottom: 4 }}>{a.service}</div>
                        <div style={{ color: "var(--mut)", fontSize: "11px" }}>{a.price}</div>
                      </td>

                      <td style={{ padding: "12px 14px", fontSize: "11.5px" }}>{a.contact}</td>

                      <td style={{ padding: "12px 14px" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                          <span style={{ fontFamily: "var(--m)", fontSize: "11px" }}>
                            {a.payAddress.slice(0, 8)}…{a.payAddress.slice(-6)}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCopy(a.payAddress, a.id)}
                            style={{
                              background: "none",
                              border: "none",
                              cursor: "pointer",
                              color: "var(--dim)",
                              fontSize: "10px",
                            }}
                            title="Copy full payment address"
                          >
                            {copiedId === a.id ? "COPIED" : "COPY"}
                          </button>
                        </div>
                      </td>

                      <td style={{ padding: "12px 14px" }}>
                        <span
                          className="badge"
                          style={{
                            borderColor:
                              a.payMode === "TOPUP_CONTRACT" ? "var(--hot)" : "var(--ln-strong)",
                            color: a.payMode === "TOPUP_CONTRACT" ? "var(--hot)" : "var(--ink)",
                            fontSize: "10px",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {a.payMode === "TOPUP_CONTRACT" ? "TOP-UP" : "DIRECT"}
                        </span>
                        <div style={{ marginTop: 6, display: "flex", gap: 4, flexWrap: "wrap" }}>
                          {a.smartAccountTransfer && (
                            <span
                              className="badge ok"
                              style={{ fontSize: "9px", padding: "1px 5px" }}
                            >
                              Smart account
                            </span>
                          )}
                          {a.erc1271 && (
                            <span
                              className="badge ok"
                              style={{ fontSize: "9px", padding: "1px 5px" }}
                            >
                              ERC-1271
                            </span>
                          )}
                          {a.stopKeyApi && (
                            <span
                              className="badge ok"
                              style={{ fontSize: "9px", padding: "1px 5px" }}
                            >
                              Stop key API
                            </span>
                          )}
                        </div>
                      </td>

                      <td style={{ padding: "12px 14px", textAlign: "right" }}>
                        <button
                          type="button"
                          className="btn btn-outline"
                          style={{ fontSize: "10px", padding: "3px 10px" }}
                          onClick={() => setDetailTarget(a)}
                        >
                          DETAILS
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      {detailTarget &&
        typeof document !== "undefined" &&
        createPortal(
          <div className="theme-modal-backdrop" onClick={() => setDetailTarget(null)}>
            <div
              className="theme-modal"
              role="dialog"
              aria-modal="true"
              aria-label={`${detailTarget.projectName} application detail`}
              style={{ maxWidth: 560 }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="theme-modal-head" style={{ alignItems: "flex-start" }}>
                <div>
                  <span className="cap" style={{ color: "var(--hot)" }}>
                    BAZAAR APPLICATION DETAIL
                  </span>
                  <h3 style={{ font: "800 24px var(--display)", margin: "8px 0 0" }}>
                    {detailTarget.projectName}
                  </h3>
                </div>
                <button
                  type="button"
                  className="btn-icon theme-modal-close"
                  onClick={() => setDetailTarget(null)}
                  aria-label="Close"
                >
                  ✕
                </button>
              </div>

              <div
                style={{
                  borderTop: "1px solid var(--ln)",
                  borderBottom: "1px solid var(--ln)",
                  padding: "16px 0",
                  marginBottom: 16,
                  display: "flex",
                  flexDirection: "column",
                  gap: 10,
                }}
              >
                <div className="kv">
                  <span>Submitted</span>
                  <span style={{ fontFamily: "var(--m)", fontSize: "12px" }}>
                    {new Date(detailTarget.createdAt).toISOString().replace("T", " ").slice(0, 19)}{" "}
                    UTC
                  </span>
                </div>
                <div className="kv">
                  <span>Application ID</span>
                  <span
                    style={{
                      fontFamily: "var(--m)",
                      fontSize: "11px",
                      wordBreak: "break-all",
                      textAlign: "right",
                    }}
                  >
                    {detailTarget.id}
                  </span>
                </div>
                <div className="kv">
                  <span>Website</span>
                  <a
                    href={detailTarget.website}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ color: "var(--hot)", fontSize: "12px", textDecoration: "none" }}
                  >
                    {detailTarget.website} ↗
                  </a>
                </div>
                <div className="kv">
                  <span>X Handle</span>
                  <span>{detailTarget.xHandle || "—"}</span>
                </div>
                <div className="kv">
                  <span>Contact</span>
                  <span style={{ fontSize: "12px", textAlign: "right" }}>
                    {detailTarget.contact}
                  </span>
                </div>
              </div>

              <div style={{ marginBottom: 16 }}>
                <span className="cap" style={{ display: "block", marginBottom: 6 }}>
                  Service offered
                </span>
                <p style={{ margin: "0 0 8px", fontSize: "13px", lineHeight: 1.5 }}>
                  {detailTarget.service}
                </p>
                <span
                  className="badge"
                  style={{ borderColor: "var(--ln-strong)", color: "var(--ink)", fontSize: "10px" }}
                >
                  {detailTarget.price}
                </span>
              </div>

              <div
                style={{
                  borderTop: "1px solid var(--ln)",
                  paddingTop: 16,
                  marginBottom: 16,
                }}
              >
                <span className="cap" style={{ display: "block", marginBottom: 10 }}>
                  Payment configuration
                </span>
                <div className="kv" style={{ marginBottom: 8 }}>
                  <span>Pay mode</span>
                  <span
                    className="badge"
                    style={{
                      borderColor:
                        detailTarget.payMode === "TOPUP_CONTRACT"
                          ? "var(--hot)"
                          : "var(--ln-strong)",
                      color:
                        detailTarget.payMode === "TOPUP_CONTRACT" ? "var(--hot)" : "var(--ink)",
                      fontSize: "10px",
                    }}
                  >
                    {detailTarget.payMode === "TOPUP_CONTRACT"
                      ? "TOP-UP CONTRACT"
                      : "DIRECT PER-ITEM"}
                  </span>
                </div>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    marginBottom: 12,
                    flexWrap: "wrap",
                  }}
                >
                  <span style={{ fontFamily: "var(--m)", fontSize: "11.5px" }}>
                    {detailTarget.payAddress}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopy(detailTarget.payAddress, `detail-${detailTarget.id}`)}
                    style={{
                      background: "none",
                      border: "none",
                      cursor: "pointer",
                      color: "var(--dim)",
                      fontSize: "10px",
                    }}
                    title="Copy full payment address"
                  >
                    {copiedId === `detail-${detailTarget.id}` ? "COPIED" : "COPY"}
                  </button>
                </div>

                <span className="cap" style={{ display: "block", marginBottom: 8 }}>
                  Readiness
                </span>
                <div
                  style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: "12.5px" }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span
                      className={detailTarget.smartAccountTransfer ? "badge ok" : "badge"}
                      style={{ fontSize: "9px", padding: "1px 6px" }}
                    >
                      {detailTarget.smartAccountTransfer ? "YES" : "NO"}
                    </span>
                    <span>Can receive transfers to an ERC-4337 smart account</span>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span
                      className={detailTarget.erc1271 ? "badge ok" : "badge"}
                      style={{ fontSize: "9px", padding: "1px 6px" }}
                    >
                      {detailTarget.erc1271 ? "YES" : "NO"}
                    </span>
                    <span>Supports ERC-1271 signature verification</span>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span
                      className={detailTarget.stopKeyApi ? "badge ok" : "badge"}
                      style={{ fontSize: "9px", padding: "1px 6px" }}
                    >
                      {detailTarget.stopKeyApi ? "YES" : "NO"}
                    </span>
                    <span>Exposes a stop-key API for machine-triggered cancellation</span>
                  </div>
                </div>
              </div>

              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => setDetailTarget(null)}
                >
                  CLOSE
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
