"use client";

import Link from "next/link";
import { useState } from "react";

export function OmnichainDocsView() {
  const [copiedSection, setCopiedSection] = useState<string | null>(null);

  const copyToClipboard = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedSection(id);
    setTimeout(() => setCopiedSection(null), 2000);
  };

  const soliditySnippet = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

interface IPassportMirror {
    struct PassportState {
        bytes32 machineId;
        address operator;
        address smartAccount;
        uint8 tier;
        bool machineFrozen;
        bool fleetFrozen;
        uint64 version;
        uint64 updatedAt;
    }

    /// @notice Returns true if machine is registered, not frozen, and status <= 24h old
    function isActive(bytes32 machineId) external view returns (bool);

    /// @notice Returns the full synchronized passport state
    function getPassport(bytes32 machineId) external view returns (PassportState memory);
}

contract AutonomousChargingStation {
    IPassportMirror public immutable mirror;

    constructor(address _mirror) {
        mirror = IPassportMirror(_mirror);
    }

    function authorizeService(bytes32 machineId) external {
        // Fail-closed verification: reverts if frozen, unregistered, or stale
        require(mirror.isActive(machineId), "MachineNotAuthorizedOrFrozen");
        
        // Dispense physical service
    }
}`;

  const tsSnippet = `import { createPublicClient, http } from "viem";
import { arbitrum } from "viem/chains";
import { passportMirrorAbi } from "@heph/shared/contracts";

const client = createPublicClient({
  chain: arbitrum,
  transport: http(),
});

const PASSPORT_MIRROR_ARBITRUM = "0x892a0e4A220d93708ff82a51f8B4785f75ea9c6a";

async function verifyMachine(machineId: \`0x\${string}\`) {
  const isActive = await client.readContract({
    address: PASSPORT_MIRROR_ARBITRUM,
    abi: passportMirrorAbi,
    functionName: "isActive",
    args: [machineId],
  });

  console.log(\`Machine \${machineId} active on Arbitrum One: \${isActive}\`);
  return isActive;
}`;

  return (
    <div className="wrap page" style={{ maxWidth: "1000px", margin: "0 auto", paddingBottom: "80px" }}>
      {/* Header */}
      <div style={{ marginBottom: "32px" }}>
        <div style={{ display: "flex", gap: "12px", alignItems: "center", marginBottom: "12px" }}>
          <Link href="/docs" className="btn btn-outline" style={{ fontSize: "11px", padding: "4px 8px" }}>
            ← DOCS OVERVIEW
          </Link>
          <span className="badge hot">LAYERZERO V2 MESSAGING</span>
        </div>
        <h1 style={{ font: "800 clamp(32px, 5vw, 48px) var(--display)", margin: "0 0 12px", letterSpacing: "-0.01em" }}>
          OMNICHAIN MACHINE PASSPORT
        </h1>
        <p className="lead" style={{ color: "var(--mut)", fontSize: "16px", lineHeight: 1.6 }}>
          Verify physical machine identity, operator attestation, and kill-switch status from destination chains (Arbitrum One, Base) without bridging funds.
        </p>
      </div>

      {/* Core Principle Alert */}
      <div
        style={{
          border: "1px solid var(--hot)",
          background: "rgba(255, 90, 31, 0.05)",
          padding: "20px",
          borderRadius: "4px",
          marginBottom: "32px",
        }}
      >
        <span className="cap" style={{ color: "var(--hot)", fontWeight: 800 }}>
          ARCHITECTURAL INVARIANT // SINGLE SOURCE OF TRUTH
        </span>
        <p style={{ margin: "8px 0 0", fontSize: "14px", lineHeight: 1.6 }}>
          <strong>Robinhood Chain Mainnet (Chain 4663)</strong> is the permanent source of truth. Machine accounts, USDG revenue, Talos spending caps, and Uniswap v4 swaps <strong>never move</strong> to other chains. Destination chains receive read-only status mirrors via LayerZero V2.
        </p>
      </div>

      {/* Deployed Network Parameters */}
      <div style={{ marginBottom: "40px" }}>
        <h2 style={{ font: "700 24px var(--display)", borderBottom: "1px solid var(--ln-strong)", paddingBottom: "8px" }}>
          1. NETWORK & CONTRACT REGISTRY
        </h2>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px", marginTop: "12px" }}>
            <thead>
              <tr style={{ background: "var(--bg-panel)", textAlign: "left" }}>
                <th style={{ padding: "10px", border: "1px solid var(--line)" }}>Chain</th>
                <th style={{ padding: "10px", border: "1px solid var(--line)" }}>Role</th>
                <th style={{ padding: "10px", border: "1px solid var(--line)" }}>Chain ID</th>
                <th style={{ padding: "10px", border: "1px solid var(--line)" }}>Endpoint ID (eid)</th>
                <th style={{ padding: "10px", border: "1px solid var(--line)" }}>Contract Address</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td style={{ padding: "10px", border: "1px solid var(--line)" }}>Robinhood Chain Mainnet</td>
                <td style={{ padding: "10px", border: "1px solid var(--line)" }}>Broadcaster (SSOT)</td>
                <td style={{ padding: "10px", border: "1px solid var(--line)" }}>4663</td>
                <td style={{ padding: "10px", border: "1px solid var(--line)" }}>30300</td>
                <td style={{ padding: "10px", border: "1px solid var(--line)", fontFamily: "monospace" }}>0x2B92B06834B45fA131fA794266138670A880D1b8</td>
              </tr>
              <tr>
                <td style={{ padding: "10px", border: "1px solid var(--line)" }}>Arbitrum One</td>
                <td style={{ padding: "10px", border: "1px solid var(--line)" }}>Mirror (Read-Only)</td>
                <td style={{ padding: "10px", border: "1px solid var(--line)" }}>42161</td>
                <td style={{ padding: "10px", border: "1px solid var(--line)" }}>30110</td>
                <td style={{ padding: "10px", border: "1px solid var(--line)", fontFamily: "monospace" }}>0x892a0e4A220d93708ff82a51f8B4785f75ea9c6a</td>
              </tr>
              <tr>
                <td style={{ padding: "10px", border: "1px solid var(--line)" }}>Base Mainnet</td>
                <td style={{ padding: "10px", border: "1px solid var(--line)" }}>Mirror (Read-Only)</td>
                <td style={{ padding: "10px", border: "1px solid var(--line)" }}>8453</td>
                <td style={{ padding: "10px", border: "1px solid var(--line)" }}>30184</td>
                <td style={{ padding: "10px", border: "1px solid var(--line)", fontFamily: "monospace" }}>0x892a0e4A220d93708ff82a51f8B4785f75ea9c6a</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* Solidity Integration Snippet */}
      <div style={{ marginBottom: "40px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px" }}>
          <h2 style={{ font: "700 24px var(--display)", margin: 0 }}>
            2. ON-CHAIN VERIFICATION (SOLIDITY)
          </h2>
          <button
            type="button"
            className="btn btn-outline"
            style={{ fontSize: "11px", padding: "4px 8px" }}
            onClick={() => copyToClipboard(soliditySnippet, "solidity")}
          >
            {copiedSection === "solidity" ? "COPIED ✓" : "COPY SOLIDITY"}
          </button>
        </div>
        <pre
          style={{
            background: "var(--box)",
            border: "1px solid var(--line)",
            padding: "16px",
            borderRadius: "4px",
            overflowX: "auto",
            fontSize: "12px",
            fontFamily: "var(--font-mono, monospace)",
            lineHeight: 1.5,
          }}
        >
          {soliditySnippet}
        </pre>
      </div>

      {/* TypeScript Integration Snippet */}
      <div style={{ marginBottom: "40px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px" }}>
          <h2 style={{ font: "700 24px var(--display)", margin: 0 }}>
            3. OFF-CHAIN / BACKEND VERIFICATION (TYPESCRIPT & VIEM)
          </h2>
          <button
            type="button"
            className="btn btn-outline"
            style={{ fontSize: "11px", padding: "4px 8px" }}
            onClick={() => copyToClipboard(tsSnippet, "ts")}
          >
            {copiedSection === "ts" ? "COPIED ✓" : "COPY TYPESCRIPT"}
          </button>
        </div>
        <pre
          style={{
            background: "var(--box)",
            border: "1px solid var(--line)",
            padding: "16px",
            borderRadius: "4px",
            overflowX: "auto",
            fontSize: "12px",
            fontFamily: "var(--font-mono, monospace)",
            lineHeight: 1.5,
          }}
        >
          {tsSnippet}
        </pre>
      </div>

      {/* Security Properties */}
      <div>
        <h2 style={{ font: "700 24px var(--display)", borderBottom: "1px solid var(--ln-strong)", paddingBottom: "8px" }}>
          4. FAIL-CLOSED SECURITY GUARANTEES
        </h2>
        <ul style={{ fontSize: "14px", lineHeight: 1.8, paddingLeft: "20px" }}>
          <li>
            <strong>Freeze Priority:</strong> When an operator or guardian triggers the Kill Switch on Robinhood Chain, the status is pushed to LayerZero within 1 block (target destination propagation &lt; 5 minutes).
          </li>
          <li>
            <strong>Monotonic Versioning:</strong> Mirror strictly rejects out-of-order messages (if incoming <code>version &le; stored.version</code>), preventing stale updates from overwriting new states.
          </li>
          <li>
            <strong>Staleness Timeout (24 Hours):</strong> If LayerZero messaging stalls and no update occurs for 24 hours, <code>isActive()</code> automatically returns <code>false</code>.
          </li>
          <li>
            <strong>Explicit Multi-DVN Verification:</strong> All routes mandate 2 independent Decentralized Verifier Networks (LayerZero Labs + Independent DVN), preventing single points of failure.
          </li>
        </ul>
      </div>
    </div>
  );
}
