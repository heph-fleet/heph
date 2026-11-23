"use client";

import { useState } from "react";
import Link from "next/link";

interface CodeBlockProps {
  code: string;
  lang?: string;
  output?: string;
}

function CodeBlock({ code, lang = "bash", output }: CodeBlockProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback
    }
  };

  return (
    <div style={{ marginBottom: 16 }}>
      <div
        style={{
          background: "var(--bg-input)",
          border: "1px solid var(--ln-strong)",
          position: "relative",
          fontFamily: "var(--m)",
          fontSize: "12px",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            padding: "6px 12px",
            borderBottom: "1px solid var(--ln)",
            background: "var(--bg-panel)",
          }}
        >
          <span style={{ color: "var(--dim)", fontSize: "10px", textTransform: "uppercase", fontWeight: 700 }}>
            {lang}
          </span>
          <button
            type="button"
            onClick={handleCopy}
            style={{
              background: "var(--bg-card)",
              border: "1px solid var(--ln)",
              color: copied ? "var(--ok)" : "var(--ink)",
              fontSize: "10px",
              padding: "2px 8px",
              cursor: "pointer",
              fontFamily: "var(--m)",
              fontWeight: 700,
            }}
          >
            {copied ? "COPIED!" : "COPY"}
          </button>
        </div>
        <pre style={{ margin: 0, padding: "12px 14px", overflowX: "auto", color: "var(--ink)", lineHeight: 1.5 }}>
          <code>{code}</code>
        </pre>
      </div>

      {output && (
        <div
          style={{
            background: "var(--bg-panel)",
            border: "1px dashed var(--ln)",
            borderTop: "none",
            padding: "10px 14px",
            fontFamily: "var(--m)",
            fontSize: "11px",
            color: "var(--mut)",
            overflowX: "auto",
            lineHeight: 1.5,
          }}
        >
          <div style={{ color: "var(--hot)", fontSize: "9px", marginBottom: 4, letterSpacing: "0.06em", fontWeight: 700 }}>
            EXPECTED OUTPUT //
          </div>
          <pre style={{ margin: 0, whiteSpace: "pre-wrap", color: "var(--mut)" }}>
            {output}
          </pre>
        </div>
      )}
    </div>
  );
}

interface WindowWithEthereum {
  ethereum?: {
    request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
  };
}

export function QuickstartView() {
  const [walletAdded, setWalletAdded] = useState(false);
  const [walletError, setWalletError] = useState<string | null>(null);

  const handleAddNetwork = async () => {
    setWalletError(null);
    const win = typeof window !== "undefined" ? (window as unknown as WindowWithEthereum) : null;
    if (!win?.ethereum) {
      setWalletError("MetaMask or compatible EVM wallet not detected. Please add manually.");
      return;
    }

    try {
      await win.ethereum.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: "0x1237", // 4663 in hex
            chainName: "Robinhood Chain",
            nativeCurrency: {
              name: "Ether",
              symbol: "ETH",
              decimals: 18,
            },
            rpcUrls: ["https://rpc.robinhoodchain.com"],
            blockExplorerUrls: ["https://robinhoodchain.blockscout.com"],
          },
        ],
      });
      setWalletAdded(true);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to add network to wallet";
      setWalletError(msg);
    }
  };

  return (
    <div style={{ maxWidth: 880, margin: "0 auto", padding: "40px 20px" }}>
      {/* Eyebrow & Nav */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <Link href="/campaign" className="btn btn-outline" style={{ fontSize: "11px", padding: "4px 10px" }}>
            ← CAMPAIGN
          </Link>
          <span className="cap" style={{ letterSpacing: "0.08em" }}>
            DOCUMENTATION // DEVELOPER QUICKSTART
          </span>
        </div>
        <Link href="/passport" className="btn btn-outline" style={{ fontSize: "11px", padding: "4px 10px" }}>
          VIEW ALL PASSPORTS →
        </Link>
      </div>

      {/* Hero Title */}
      <div style={{ marginBottom: 40 }}>
        <h1 style={{ font: "800 clamp(28px, 5vw, 44px) var(--display)", margin: "0 0 12px", lineHeight: 1.1 }}>
          Register your first machine <span className="hot">in 5 minutes.</span>
        </h1>
        <p className="lead" style={{ margin: 0, fontSize: "16px" }}>
          A step-by-step beginner guide to creating an on-chain Machine Identity, setting spend guardrails, and claiming your Machine Passport on Robinhood Chain Mainnet.
        </p>
      </div>

      {/* Security Notice Callout */}
      <div
        className="panel"
        style={{
          borderLeft: "4px solid var(--hot)",
          padding: 16,
          marginBottom: 36,
          background: "rgba(255, 90, 31, 0.05)",
        }}
      >
        <span className="cap" style={{ color: "var(--hot)", fontWeight: 700, display: "block", marginBottom: 4 }}>
          SECURITY WARNING · NEVER EXPOSE PRIVATE KEYS
        </span>
        <p style={{ margin: 0, fontSize: "13px", color: "var(--ink)", lineHeight: 1.5 }}>
          Use a <strong>fresh dedicated operator wallet</strong> with only the funds required for registration. Never share your seed phrase or operator private key. HEPH team members and contracts will <strong>never ask</strong> for your private key.
        </p>
      </div>

      {/* Steps List */}
      <div style={{ display: "flex", flexDirection: "column", gap: 36 }}>
        {/* Step 1 */}
        <section className="panel" style={{ padding: 24 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
            <span
              style={{
                background: "var(--hot)",
                color: "#ffffff",
                fontFamily: "var(--display)",
                fontWeight: 800,
                fontSize: "14px",
                width: 24,
                height: 24,
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              1
            </span>
            <h2 style={{ font: "800 20px var(--display)", margin: 0 }}>What you need</h2>
          </div>
          <ul style={{ margin: 0, paddingLeft: 20, fontSize: "14px", lineHeight: 1.6, color: "var(--dim)" }}>
            <li><strong style={{ color: "var(--ink)" }}>EVM Wallet:</strong> MetaMask, Rabby, or any browser wallet.</li>
            <li><strong style={{ color: "var(--ink)" }}>Runtime:</strong> Node.js 20+ (with npm/bun) or Python 3.10+.</li>
            <li><strong style={{ color: "var(--ink)" }}>Registration Fee:</strong> Exactly <strong>2.0 USDG</strong> + minimal ETH gas (&lt; $0.01) on Robinhood Chain Mainnet. (Paid by participant).</li>
          </ul>
        </section>

        {/* Step 2 */}
        <section className="panel" style={{ padding: 24 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
            <span
              style={{
                background: "var(--hot)",
                color: "#ffffff",
                fontFamily: "var(--display)",
                fontWeight: 800,
                fontSize: "14px",
                width: 24,
                height: 24,
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              2
            </span>
            <h2 style={{ font: "800 20px var(--display)", margin: 0 }}>Add Robinhood Chain to your wallet</h2>
          </div>
          <p style={{ fontSize: "14px", color: "var(--dim)", marginBottom: 16 }}>
            Robinhood Chain is an EVM-compatible Layer 2 powered by Arbitrum Orbit. Click the button below to add the network automatically to your wallet.
          </p>

          <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", marginBottom: 16 }}>
            <button
              type="button"
              className="btn"
              onClick={handleAddNetwork}
              style={{ padding: "8px 16px", fontSize: "12px" }}
            >
              + ADD ROBINHOOD CHAIN TO WALLET
            </button>
            {walletAdded && <span className="cap ok">✓ Network successfully configured in wallet!</span>}
            {walletError && <span className="cap bad">⚠ {walletError}</span>}
          </div>

          <div style={{ background: "var(--bg-panel)", border: "1px solid var(--ln)", padding: 14, fontSize: "12px" }}>
            <div className="kv" style={{ marginBottom: 4 }}>
              <span>Network Name</span>
              <span style={{ color: "var(--ink)" }}>Robinhood Chain</span>
            </div>
            <div className="kv" style={{ marginBottom: 4 }}>
              <span>Chain ID</span>
              <span style={{ color: "var(--ink)", fontFamily: "var(--m)" }}>4663 (0x1237)</span>
            </div>
            <div className="kv" style={{ marginBottom: 4 }}>
              <span>Public RPC</span>
              <span style={{ color: "var(--ink)", fontFamily: "var(--m)" }}>https://rpc.robinhoodchain.com</span>
            </div>
            <div className="kv" style={{ marginBottom: 4 }}>
              <span>Currency Symbol</span>
              <span style={{ color: "var(--ink)" }}>ETH</span>
            </div>
            <div className="kv">
              <span>Block Explorer</span>
              <span style={{ color: "var(--hot)", fontFamily: "var(--m)" }}>https://robinhoodchain.blockscout.com</span>
            </div>
          </div>
        </section>

        {/* Step 3 */}
        <section className="panel" style={{ padding: 24 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
            <span
              style={{
                background: "var(--hot)",
                color: "#ffffff",
                fontFamily: "var(--display)",
                fontWeight: 800,
                fontSize: "14px",
                width: 24,
                height: 24,
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              3
            </span>
            <h2 style={{ font: "800 20px var(--display)", margin: 0 }}>Get USDG on Robinhood Chain</h2>
          </div>
          <p style={{ fontSize: "14px", color: "var(--dim)", lineHeight: 1.5, marginBottom: 12 }}>
            Registering a machine on the canonical <code style={{ color: "var(--hot)" }}>MachineRegistry</code> burns/locks <strong>2 USDG</strong> protocol fee. To get USDG:
          </p>
          <ol style={{ margin: 0, paddingLeft: 20, fontSize: "13px", lineHeight: 1.6, color: "var(--dim)" }}>
            <li>Deposit a small amount of ETH into Robinhood Chain for gas (~$1 worth of ETH is enough for dozens of txs).</li>
            <li>Swap ETH for at least <strong>2.0 USDG</strong> on the Robinhood Uniswap v4 DEX or DEX aggregator.</li>
            <li>Token Contract Address for USDG on Robinhood Chain (Chain 4663): <code style={{ color: "var(--ink)", fontFamily: "var(--m)" }}>0x2C04e84b726487920A3A0Ac052C82302824C8c00</code>.</li>
          </ol>
        </section>

        {/* Step 4 */}
        <section className="panel" style={{ padding: 24 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
            <span
              style={{
                background: "var(--hot)",
                color: "#ffffff",
                fontFamily: "var(--display)",
                fontWeight: 800,
                fontSize: "14px",
                width: 24,
                height: 24,
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              4
            </span>
            <h2 style={{ font: "800 20px var(--display)", margin: 0 }}>Install the Forge SDK</h2>
          </div>
          <p style={{ fontSize: "14px", color: "var(--dim)", marginBottom: 12 }}>
            Install the CLI or library in your project directory:
          </p>
          <CodeBlock
            code={`npm install -g @heph/forge-sdk\n# or run directly with npx`}
            lang="bash"
          />
        </section>

        {/* Step 5 */}
        <section className="panel" style={{ padding: 24 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
            <span
              style={{
                background: "var(--hot)",
                color: "#ffffff",
                fontFamily: "var(--display)",
                fontWeight: 800,
                fontSize: "14px",
                width: 24,
                height: 24,
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              5
            </span>
            <h2 style={{ font: "800 20px var(--display)", margin: 0 }}>Create your machine identity</h2>
          </div>
          <p style={{ fontSize: "14px", color: "var(--dim)", marginBottom: 12 }}>
            Run the Forge CLI onboarding command. Replace <code style={{ color: "var(--hot)" }}>0xYourWalletAddress</code> with your active Robinhood Chain wallet address:
          </p>
          <CodeBlock
            code={`npx @heph/forge-sdk machine create \\
  --chain robinhood \\
  --operator 0x911b32d207ecfb9b8702b88f343a45c381fbb462 \\
  --name "Autonomous-Delivery-Drone"`}
            lang="bash"
            output={`=======================================================
 🤖 HEPH MACHINE IDENTITY CREATED (ONBOARDING) 
=======================================================
 Machine Name         : Autonomous-Delivery-Drone
 Machine ID           : 0x8a9143fe53d08cbb3111b22e1b1d3d6396e987920ab6a88b56d35ee4bf5820a1
 Operator (Owner)     : 0x911b32d207ecfb9b8702b88f343a45c381fbb462
 Hardware Signer (Key): 0x70997970C51812dc3A010C7d01b50e0d17dc79C8
 Machine Account (4337): 0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f97

--- Registration Transaction to MachineRegistry ---
 Target Contract : 0x45a173603B6B71B307CCf709bd0Fb0723F715B31
 Calldata        : 0x6e289f81000000000000000000000000...
=======================================================`}
          />
          <p style={{ fontSize: "13px", color: "var(--dim)", marginTop: 8 }}>
            Save your generated <strong style={{ color: "var(--ink)" }}>Machine ID</strong>! You will need it to view your passport and submit to the campaign.
          </p>
        </section>

        {/* Step 6 */}
        <section className="panel" style={{ padding: 24 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
            <span
              style={{
                background: "var(--hot)",
                color: "#ffffff",
                fontFamily: "var(--display)",
                fontWeight: 800,
                fontSize: "14px",
                width: 24,
                height: 24,
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              6
            </span>
            <h2 style={{ font: "800 20px var(--display)", margin: 0 }}>Register and set spend policy</h2>
          </div>
          <p style={{ fontSize: "14px", color: "var(--dim)", marginBottom: 12 }}>
            You can broadcast the registration transaction via cast or Node.js script. Here is a minimal 10-line script to register and activate your Talos spend policy:
          </p>
          <CodeBlock
            code={`import { Forge } from "@heph/forge-sdk";

const forge = await Forge.connect({
  chain: "robinhood",
  rpcUrl: "https://rpc.robinhoodchain.com"
});

// Broadcast machine registration with daily cap: 50 USDG, per-swap cap: 10 USDG
const tx = await forge.machines.register({
  name: "Autonomous-Delivery-Drone",
  dailyCapUsdg: "50000000", // 50 USDG (6 decimals)
  perTxCapUsdg: "10000000", // 10 USDG
});

console.log("Registration Tx:", tx.hash);`}
            lang="typescript"
            output={`Registration Tx: 0x9f83bbd7c6e408... [Confirmed on Robinhood Chain]`}
          />
        </section>

        {/* Step 7 */}
        <section className="panel" style={{ padding: 24 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
            <span
              style={{
                background: "var(--hot)",
                color: "#ffffff",
                fontFamily: "var(--display)",
                fontWeight: 800,
                fontSize: "14px",
                width: 24,
                height: 24,
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              7
            </span>
            <h2 style={{ font: "800 20px var(--display)", margin: 0 }}>Open your Machine Passport</h2>
          </div>
          <p style={{ fontSize: "14px", color: "var(--dim)", marginBottom: 12 }}>
            Your machine identity is live on-chain immediately! You can view its status, spend policy, and live activity at:
          </p>
          <div style={{ background: "var(--bg-panel)", border: "1px solid var(--ln)", padding: "10px 14px", marginBottom: 12, fontFamily: "var(--m)", fontSize: "13px" }}>
            <span style={{ color: "var(--dim)" }}>URL: </span>
            <span style={{ color: "var(--hot)" }}>https://hephfleet.tech/passport/[your-machine-id]</span>
          </div>
          <p style={{ fontSize: "13px", color: "var(--dim)" }}>
            Tip: You can search your Machine ID directly in the top search bar of the <Link href="/passport" style={{ color: "var(--ink)", textDecoration: "underline" }}>Passport Directory</Link>.
          </p>
        </section>

        {/* Step 8 */}
        <section className="panel" style={{ padding: 24, borderColor: "var(--hot)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
            <span
              style={{
                background: "var(--hot)",
                color: "#ffffff",
                fontFamily: "var(--display)",
                fontWeight: 800,
                fontSize: "14px",
                width: 24,
                height: 24,
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              8
            </span>
            <h2 style={{ font: "800 20px var(--display)", margin: 0 }}>Submit to the campaign</h2>
          </div>
          <p style={{ fontSize: "14px", color: "var(--dim)", marginBottom: 16 }}>
            Head over to the Campaign page, connect your operator wallet, and submit your Machine ID before the deadline on Nov 25, 2026.
          </p>

          <Link href="/campaign" className="btn" style={{ padding: "10px 20px" }}>
            SUBMIT TO CAMPAIGN (CLAIM $100 / $25 USDG) →
          </Link>
        </section>

        {/* Step 9: Troubleshooting */}
        <section className="panel" style={{ padding: 24 }}>
          <h2 style={{ font: "800 20px var(--display)", margin: "0 0 16px" }}>
            Troubleshooting: 5 Most Common Errors
          </h2>

          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div style={{ borderBottom: "1px solid var(--ln)", paddingBottom: 12 }}>
              <strong style={{ color: "var(--bad)", fontSize: "13px", fontFamily: "var(--m)", display: "block", marginBottom: 4 }}>
                1. INSUFFICIENT_USDG_BALANCE
              </strong>
              <p style={{ margin: 0, fontSize: "13px", color: "var(--dim)" }}>
                <strong>Cause:</strong> Your operator wallet does not have at least 2.0 USDG.<br />
                <strong>Fix:</strong> Obtain 2.0 USDG on Robinhood Chain using the token address <code style={{ color: "var(--ink)" }}>0x2C04e84b726487920A3A0Ac052C82302824C8c00</code>.
              </p>
            </div>

            <div style={{ borderBottom: "1px solid var(--ln)", paddingBottom: 12 }}>
              <strong style={{ color: "var(--bad)", fontSize: "13px", fontFamily: "var(--m)", display: "block", marginBottom: 4 }}>
                2. WRONG_NETWORK / CHAIN_ID_MISMATCH
              </strong>
              <p style={{ margin: 0, fontSize: "13px", color: "var(--dim)" }}>
                <strong>Cause:</strong> Wallet or RPC is pointed to an incorrect chain or testnet.<br />
                <strong>Fix:</strong> Connect to Robinhood Chain Mainnet (Chain ID 4663 / hex 0x1237). Use the button in Step 2 above.
              </p>
            </div>

            <div style={{ borderBottom: "1px solid var(--ln)", paddingBottom: 12 }}>
              <strong style={{ color: "var(--bad)", fontSize: "13px", fontFamily: "var(--m)", display: "block", marginBottom: 4 }}>
                3. NOT_OPERATOR
              </strong>
              <p style={{ margin: 0, fontSize: "13px", color: "var(--dim)" }}>
                <strong>Cause:</strong> The wallet signing the submission message does not match the on-chain machine operator.<br />
                <strong>Fix:</strong> Connect RainbowKit with the exact operator address registered in `MachineRegistry`.
              </p>
            </div>

            <div style={{ borderBottom: "1px solid var(--ln)", paddingBottom: 12 }}>
              <strong style={{ color: "var(--bad)", fontSize: "13px", fontFamily: "var(--m)", display: "block", marginBottom: 4 }}>
                4. REGISTERED_BEFORE_CAMPAIGN
              </strong>
              <p style={{ margin: 0, fontSize: "13px", color: "var(--dim)" }}>
                <strong>Cause:</strong> The machine was registered on-chain before the campaign opened (`2026-11-21T00:00:00Z`).<br />
                <strong>Fix:</strong> Run `forge machine create` and register a new machine identity during the active campaign period.
              </p>
            </div>

            <div>
              <strong style={{ color: "var(--bad)", fontSize: "13px", fontFamily: "var(--m)", display: "block", marginBottom: 4 }}>
                5. TIER_FULL / CAMPAIGN_CLOSED
              </strong>
              <p style={{ margin: 0, fontSize: "13px", color: "var(--dim)" }}>
                <strong>Cause:</strong> Reward slots and waiting lists have reached capacity or the campaign passed Nov 25, 23:59 UTC.<br />
                <strong>Fix:</strong> Check <Link href="/campaign" style={{ color: "var(--hot)" }}>/campaign</Link> for live slot availability or waiting list status.
              </p>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
