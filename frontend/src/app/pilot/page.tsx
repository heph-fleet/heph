"use client";

import { useState } from "react";
import { API_BASE_URL, isApiReachable } from "@/lib/api";

function ChargingStationIcon({ className = "" }: { className?: string }) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M4 3h10a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" />
      <path d="M8 10l3-4v4h3l-4 5v-3H7z" fill="currentColor" fillOpacity="0.25" />
      <path d="M16 10h2a2 2 0 0 1 2 2v3a2 2 0 0 0 2 2" />
      <circle cx="22" cy="14" r="1" fill="currentColor" />
      <line x1="2" y1="19" x2="16" y2="19" strokeWidth="1.5" />
    </svg>
  );
}

function DeliveryRobotIcon({ className = "" }: { className?: string }) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <rect x="3" y="7" width="18" height="10" rx="2" />
      <path d="M12 3v4" />
      <circle cx="12" cy="3" r="1.5" fill="currentColor" />
      <path d="M7 11h10" strokeDasharray="2 2" />
      <circle cx="6" cy="19" r="2.5" />
      <circle cx="18" cy="19" r="2.5" />
      <circle cx="6" cy="19" r="1" fill="currentColor" />
      <circle cx="18" cy="19" r="1" fill="currentColor" />
    </svg>
  );
}

function DroneIcon({ className = "" }: { className?: string }) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="3" fill="currentColor" fillOpacity="0.15" />
      <line x1="7.5" y1="7.5" x2="9.8" y2="9.8" />
      <line x1="16.5" y1="7.5" x2="14.2" y2="9.8" />
      <line x1="7.5" y1="16.5" x2="9.8" y2="14.2" />
      <line x1="16.5" y1="16.5" x2="14.2" y2="14.2" />
      <circle cx="5" cy="5" r="3" />
      <circle cx="19" cy="5" r="3" />
      <circle cx="5" cy="19" r="3" />
      <circle cx="19" cy="19" r="3" />
      <circle cx="12" cy="12" r="1.2" fill="currentColor" />
    </svg>
  );
}

function SensorIcon({ className = "" }: { className?: string }) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <rect x="7" y="10" width="10" height="11" rx="2" />
      <line x1="12" y1="3" x2="12" y2="10" />
      <circle cx="12" cy="3" r="1.5" fill="currentColor" />
      <path d="M5 8a9 9 0 0 1 14 0" />
      <path d="M8 5.5a5.5 5.5 0 0 1 8 0" />
      <circle cx="12" cy="15" r="1.5" fill="currentColor" />
    </svg>
  );
}

function OtherHardwareIcon({ className = "" }: { className?: string }) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <rect x="5" y="5" width="14" height="14" rx="2" />
      <rect x="9" y="9" width="6" height="6" fill="currentColor" fillOpacity="0.25" />
      <line x1="9" y1="1" x2="9" y2="5" />
      <line x1="15" y1="1" x2="15" y2="5" />
      <line x1="9" y1="19" x2="9" y2="23" />
      <line x1="15" y1="19" x2="15" y2="23" />
      <line x1="1" y1="9" x2="5" y2="9" />
      <line x1="1" y1="15" x2="5" y2="15" />
      <line x1="19" y1="9" x2="23" y2="9" />
      <line x1="19" y1="15" x2="23" y2="15" />
    </svg>
  );
}

const MACHINE_OPTIONS = [
  {
    type: "Charging stations",
    title: "Charging Stations",
    tag: "EV DOCKS · POWER GRIDS",
    icon: ChargingStationIcon,
  },
  {
    type: "Delivery robots",
    title: "Delivery Robots",
    tag: "AUTONOMOUS ROVERS · AMRS",
    icon: DeliveryRobotIcon,
  },
  {
    type: "Drones",
    title: "Drones & Aerial",
    tag: "UAV FLEETS · INSPECTION",
    icon: DroneIcon,
  },
  {
    type: "Sensors",
    title: "Sensors & Telemetry",
    tag: "IOT NODES · WEATHER HUBS",
    icon: SensorIcon,
  },
  {
    type: "Other",
    title: "Other Hardware",
    tag: "EMBEDDED SOC · CUSTOM",
    icon: OtherHardwareIcon,
  },
] as const;

export default function PilotPage() {
  const [operatorName, setOperatorName] = useState("");
  const [machineType, setMachineType] = useState("Charging stations");
  const [deviceCount, setDeviceCount] = useState<number | "">("");
  const [email, setEmail] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [sentOnChain, setSentOnChain] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!operatorName.trim()) {
      setErrorMsg("Operator name is required.");
      return;
    }
    if (!deviceCount || Number(deviceCount) < 1) {
      setErrorMsg("Please enter a valid number of devices (at least 1).");
      return;
    }
    if (!email.trim() || !email.includes("@")) {
      setErrorMsg("Please enter a valid contact email.");
      return;
    }

    // Send to the backend when reachable; fall back to local demo mode.
    if (isApiReachable()) {
      setIsSending(true);
      try {
        const res = await fetch(`${API_BASE_URL}/api/pilot/applications`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            operatorName: operatorName.trim(),
            machineType,
            deviceCount: Number(deviceCount),
            email: email.trim(),
          }),
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          throw new Error(err.error || "Failed to submit pilot application");
        }
        setSentOnChain(true);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Failed to submit application");
        setIsSending(false);
        return;
      }
      setIsSending(false);
    }

    setErrorMsg(null);
    setSubmitted(true);
  };

  return (
    <main id="v-pilot" className="view on">
      <div className="wrap page">
        <span className="cap">PILOT PROGRAM</span>
        <h2>
          Light the <span className="hot">forge.</span>
        </h2>
        <p className="lead">
          We start with one real fleet. Tell us about yours. Founding pilot fleets receive direct
          developer support, custom hardware integration, and tight caps.
        </p>

        {!submitted ? (
          <form
            id="pf"
            onSubmit={handleSubmit}
            noValidate
            style={{ maxWidth: "580px", marginTop: "24px" }}
          >
            <label className="field">
              Operator name
              <input
                id="pf-n"
                autoComplete="organization"
                value={operatorName}
                onChange={(e) => setOperatorName(e.target.value)}
                placeholder="e.g. Aurora Logistics Corp"
                required
              />
            </label>

            <div className="field" style={{ marginBottom: "20px" }}>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: "8px",
                  flexWrap: "wrap",
                  gap: "6px",
                }}
              >
                <span style={{ color: "var(--ink)", fontWeight: 600 }}>
                  Machine type (Fleet Hardware)
                </span>
                <span
                  style={{
                    fontSize: "10px",
                    color: "var(--hot)",
                    background: "rgba(255, 90, 31, 0.08)",
                    border: "1px solid rgba(255, 90, 31, 0.25)",
                    padding: "2px 8px",
                    fontFamily: "var(--m)",
                    letterSpacing: "0.06em",
                    fontWeight: 700,
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "5px",
                  }}
                >
                  <span
                    style={{
                      width: "6px",
                      height: "6px",
                      borderRadius: "50%",
                      background: "var(--hot)",
                    }}
                  />
                  ACTIVE: {machineType.toUpperCase()}
                </span>
              </div>
              <div
                className="pilot-machine-grid"
                role="radiogroup"
                aria-label="Select machine hardware type"
              >
                {MACHINE_OPTIONS.map((opt) => {
                  const Icon = opt.icon;
                  const isSelected = machineType === opt.type;
                  const isFullSpan = opt.type === "Other";
                  return (
                    <button
                      key={opt.type}
                      type="button"
                      role="radio"
                      aria-checked={isSelected}
                      className={`pilot-machine-card ${isSelected ? "is-active" : ""} ${
                        isFullSpan ? "is-full-span" : ""
                      }`}
                      onClick={() => setMachineType(opt.type)}
                    >
                      <div className="pilot-machine-card-header">
                        <div className="pilot-machine-icon-wrap">
                          <Icon />
                        </div>
                        <div className="pilot-machine-radio" aria-hidden="true">
                          <div className="pilot-machine-radio-inner" />
                        </div>
                      </div>
                      <div className="pilot-machine-card-body">
                        <div className="pilot-machine-title">{opt.title}</div>
                        <div className="pilot-machine-tag">{opt.tag}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <label className="field">
              Number of devices
              <input
                id="pf-d"
                type="number"
                min="1"
                inputMode="numeric"
                value={deviceCount}
                onChange={(e) =>
                  setDeviceCount(e.target.value === "" ? "" : Number(e.target.value))
                }
                placeholder="10"
                required
              />
            </label>

            <label className="field">
              Contact email
              <input
                id="pf-e"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="fleet@aurora.example"
                required
              />
            </label>

            {errorMsg && (
              <div
                className="err bad"
                role="alert"
                style={{ font: "13px var(--m)", marginBottom: "16px" }}
              >
                {errorMsg}
              </div>
            )}

            <button
              className="btn"
              type="submit"
              disabled={isSending}
              style={{ border: 0, cursor: "pointer", marginTop: "8px" }}
            >
              {isSending ? "Sending…" : "Send application"}
            </button>
          </form>
        ) : (
          <div className="card" style={{ maxWidth: "520px", marginTop: "24px" }}>
            <b style={{ color: "var(--ok)" }}>
              {sentOnChain ? "Application received" : "Application recorded"}
            </b>
            <p style={{ marginTop: "8px", color: "var(--mut)" }}>
              Thank you, <b>{operatorName}</b>. Your application for{" "}
              <b>
                {deviceCount} {machineType}
              </b>{" "}
              has been logged. Our protocol team will reach out at <b>{email}</b>.
            </p>
            <button
              type="button"
              className="btn ghost"
              style={{ marginTop: "16px" }}
              onClick={() => {
                setSubmitted(false);
                setOperatorName("");
                setDeviceCount("");
                setEmail("");
              }}
            >
              Submit another application
            </button>
          </div>
        )}
      </div>
    </main>
  );
}
