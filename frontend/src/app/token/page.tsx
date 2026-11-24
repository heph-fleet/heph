"use client";

import { useState } from "react";
import Link from "next/link";
import { HEPH_TOKEN_ADDRESS } from "@heph/shared/contracts";

interface EthereumRpcProvider {
  request(args: { method: string; params?: unknown[] | Record<string, unknown> }): Promise<unknown>;
}

function CyberShieldIcon({ size = 20, className = "" }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      style={{ display: "inline-block", verticalAlign: "middle" }}
    >
      <path
        d="M12 2L3 5.5V11.5C3 16.8 6.8 21.6 12 23C17.2 21.6 21 16.8 21 11.5V5.5L12 2Z"
        fill="rgba(255, 90, 31, 0.12)"
        stroke="var(--hot)"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      <path
        d="M8.5 11.5L11 14L15.5 9.5"
        stroke="var(--hot)"
        strokeWidth="2"
        strokeLinecap="square"
        strokeLinejoin="miter"
      />
      <circle cx="12" cy="5.5" r="1" fill="var(--hot)" />
      <circle cx="12" cy="19.5" r="1" fill="var(--hot)" />
    </svg>
  );
}

function WalletIcon({ size = 18, className = "" }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      style={{ display: "inline-block", verticalAlign: "middle" }}
    >
      <rect
        x="2.5"
        y="5.5"
        width="19"
        height="13"
        rx="2"
        stroke="currentColor"
        strokeWidth="1.75"
      />
      <path d="M2.5 9.5H21.5" stroke="currentColor" strokeWidth="1.5" />
      <path d="M15.5 13H19V15.5H15.5V13Z" fill="var(--hot)" stroke="var(--hot)" strokeWidth="1" />
      <circle cx="17.25" cy="14.25" r="0.75" fill="var(--bg)" />
    </svg>
  );
}

const TOKEN_LIST_JSON = JSON.stringify(
  {
    $schema: "http://json-schema.org/draft-07/schema#",
    name: "HEPH Official Token List",
    timestamp: "2026-11-24T00:00:00.000Z",
    version: { major: 1, minor: 0, patch: 0 },
    keywords: ["heph", "depin", "robinhood", "physical-ai", "erc20"],
    tokens: [
      {
        chainId: 4663,
        address: HEPH_TOKEN_ADDRESS,
        name: "HEPH AI",
        symbol: "HEPH",
        decimals: 18,
        logoURI: "https://www.hephfleet.tech/brand/heph-mark.png",
      },
    ],
  },
  null,
  2,
);

interface EcosystemContract {
  id: string;
  name: string;
  role: string;
  address: string;
  status: string;
  badge: string;
  description: string;
  securityNote: string;
}

const ECOSYSTEM_CONTRACTS: EcosystemContract[] = [
  {
    id: "token",
    name: "$HEPH Token",
    role: "Utility, Trust-Bond & Gas Fuel",
    address: HEPH_TOKEN_ADDRESS,
    status: "Active Mainnet (4663)",
    badge: "OWNERLESS & IMMUTABLE",
    description:
      "Standard ERC-20 token serving as the economic bond and gas currency for physical autonomous machines.",
    securityNote:
      "0.00% Transfer fee. Zero minting functions in bytecode. No pause, blacklist, or proxy admin backdoor.",
  },
  {
    id: "registry",
    name: "MachineRegistry",
    role: "Hardware Identity & Talos Policy Caps",
    address: "0x45a17360216260B5F456747A137F736F50b15b31",
    status: "Active Mainnet (4663)",
    badge: "HARDWARE SSOT",
    description:
      "Stores physical module identities, nonces, and hardware daily spend caps (Talos Policy).",
    securityNote:
      "Stateless verification engine. Holds zero user or token funds; verifies EIP-712 cryptographic proofs.",
  },
  {
    id: "paymaster",
    name: "HephPaymaster",
    role: "ERC-4337 Gas Sponsorship Relayer",
    address: "0xa1739bc3483df2320b33534d8ef929c362080973",
    status: "Active Mainnet (4663)",
    badge: "ACCOUNT ABSTRACTION",
    description:
      "Sponsors native Robinhood Chain ETH gas for machines and accounts quotas in prepaid USDG balances.",
    securityNote:
      "Entrypoint v0.7 compliant. Cannot transfer or access tokens from external accounts or machine wallets.",
  },
  {
    id: "burnvault",
    name: "BurnVault & Hook Router",
    role: "AMM Protocol Fee Buyback & Burning",
    address: "0xeadd04d55b0a34b220d1c7648f8a8bb231a073af",
    status: "Stage 2 Architecture (46630)",
    badge: "DEFLATIONARY SINK",
    description:
      "Collects 30% creator fee and 20% protocol fee from Uniswap v4 pools, permanently burning $HEPH.",
    securityNote:
      "One-way deflationary sink. Every executed burn emits the on-chain Forged(uint256 amount) event.",
  },
];

export default function TokenPage() {
  const [copied, setCopied] = useState(false);
  const [copiedContractId, setCopiedContractId] = useState<string | null>(null);
  const [watchStatus, setWatchStatus] = useState<string | null>(null);
  const [isAdding, setIsAdding] = useState(false);
  const [tokenListOpen, setTokenListOpen] = useState(false);
  const [tokenListCopied, setTokenListCopied] = useState(false);

  const copyToClipboard = () => {
    navigator.clipboard.writeText(HEPH_TOKEN_ADDRESS);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const copyContractAddress = (address: string, id: string) => {
    navigator.clipboard.writeText(address);
    setCopiedContractId(id);
    setTimeout(() => setCopiedContractId(null), 2000);
  };

  const copyTokenList = () => {
    navigator.clipboard.writeText(TOKEN_LIST_JSON);
    setTokenListCopied(true);
    setTimeout(() => setTokenListCopied(false), 2000);
  };

  const handleAddToWallet = async () => {
    if (typeof window === "undefined" || !("ethereum" in window)) {
      setWatchStatus("Web3 wallet (MetaMask, Rabby, Coinbase) not detected.");
      setTimeout(() => setWatchStatus(null), 3500);
      return;
    }

    try {
      setIsAdding(true);
      setWatchStatus(null);
      const ethereum = (window as unknown as { ethereum: EthereumRpcProvider }).ethereum;

      const currentChainId = await ethereum.request({ method: "eth_chainId" });
      const targetChainIdHex = "0x1237"; // 4663 in hex

      if (currentChainId !== targetChainIdHex) {
        try {
          await ethereum.request({
            method: "wallet_switchEthereumChain",
            params: [{ chainId: targetChainIdHex }],
          });
        } catch (switchError: unknown) {
          const errObj = switchError as { code?: number };
          if (errObj && errObj.code === 4902) {
            await ethereum.request({
              method: "wallet_addEthereumChain",
              params: [
                {
                  chainId: targetChainIdHex,
                  chainName: "Robinhood Chain",
                  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
                  rpcUrls: ["https://rpc.mainnet.chain.robinhood.com"],
                  blockExplorerUrls: ["https://robinhoodchain.blockscout.com"],
                },
              ],
            });
          } else {
            throw switchError;
          }
        }
      }

      const wasAdded = await ethereum.request({
        method: "wallet_watchAsset",
        params: {
          type: "ERC20",
          options: {
            address: HEPH_TOKEN_ADDRESS,
            symbol: "HEPH",
            decimals: 18,
            image: "https://www.hephfleet.tech/brand/heph-mark.png",
          },
        },
      });

      if (wasAdded) {
        setWatchStatus("Successfully registered $HEPH in your wallet!");
      } else {
        setWatchStatus("Action dismissed by user.");
      }
    } catch (err: unknown) {
      console.error("Failed to add token:", err);
      const message = err instanceof Error ? err.message : "Failed to add token to wallet.";
      setWatchStatus(message);
    } finally {
      setIsAdding(false);
      setTimeout(() => setWatchStatus(null), 4000);
    }
  };

  return (
    <div
      className="token-page"
      style={{
        minHeight: "85vh",
        padding: "120px 20px 80px",
        position: "relative",
        zIndex: 1,
      }}
    >
      <div
        className="wrap"
        style={{
          maxWidth: "960px",
          margin: "0 auto",
          position: "relative",
          zIndex: 1,
        }}
      >
        {/* Navigation Breadcrumb */}
        <div style={{ marginBottom: "24px" }}>
          <Link
            href="/"
            className="cap hover:text-[var(--hot)] transition-colors"
            style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}
          >
            ← RETURN TO PROTOCOL HOME
          </Link>
        </div>

        {/* Header Section */}
        <div style={{ marginBottom: "36px", position: "relative", zIndex: 2 }}>
          <div className="cap hot" style={{ marginBottom: "10px", letterSpacing: "0.15em" }}>
            OFFICIAL TOKEN REGISTRY · ROBINHOOD CHAIN (CHAIN ID 4663)
          </div>
          <h1
            style={{
              fontFamily: "var(--d)",
              fontSize: "clamp(36px, 7vw, 68px)",
              fontWeight: 900,
              lineHeight: 1.05,
              textTransform: "uppercase",
              letterSpacing: "-0.02em",
              color: "var(--ink)",
            }}
          >
            Official $HEPH Token
          </h1>
          <p
            className="lead"
            style={{
              marginTop: "16px",
              color: "var(--mut)",
              fontSize: "18px",
              lineHeight: 1.6,
              maxWidth: "760px",
            }}
          >
            The utility, trust-bond, and deflationary gas fuel for autonomous physical robots,
            drones, and EV chargers operating on Robinhood Chain.
          </p>
        </div>

        {/* Anti-Impersonation Banner with Premium Cyber Shield */}
        <div
          className="card"
          style={{
            borderLeft: "4px solid var(--hot)",
            padding: "22px 26px",
            marginBottom: "32px",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "12px",
              marginBottom: "10px",
            }}
          >
            <CyberShieldIcon size={22} />
            <span
              className="cap hot"
              style={{ fontWeight: 700, letterSpacing: "0.12em", fontSize: "13px" }}
            >
              GENUINE CONTRACT AUTHENTICATION
            </span>
          </div>
          <p style={{ margin: 0, fontSize: "14px", color: "var(--ink)", lineHeight: 1.65 }}>
            <strong>This is the only official $HEPH contract.</strong> Any other token using our
            name, ticker, or logo on Robinhood Chain or other networks is an unauthorized copycat.
            Always verify the exact contract address below before trading or approving balances.
          </p>
        </div>

        {/* Contract Address Card (SSOT) */}
        <div
          className="card"
          style={{
            padding: "28px",
            marginBottom: "36px",
          }}
        >
          {/* Metadata Badges Strip */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: "10px",
              marginBottom: "16px",
              borderBottom: "1px solid var(--ln)",
              paddingBottom: "12px",
            }}
          >
            <div className="cap" style={{ letterSpacing: "0.08em" }}>
              TOKEN CONTRACT ADDRESS (SSOT)
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
              <span
                style={{
                  fontFamily: "var(--m)",
                  fontSize: "11px",
                  padding: "3px 8px",
                  backgroundColor: "rgba(255, 90, 31, 0.1)",
                  border: "1px solid rgba(255, 90, 31, 0.3)",
                  color: "var(--hot)",
                  letterSpacing: "0.05em",
                }}
              >
                CHAIN ID: 4663
              </span>
              <span
                style={{
                  fontFamily: "var(--m)",
                  fontSize: "11px",
                  padding: "3px 8px",
                  backgroundColor: "var(--bg-panel)",
                  border: "1px solid var(--ln)",
                  color: "var(--ink)",
                  letterSpacing: "0.05em",
                }}
              >
                STANDARD: ERC-20
              </span>
              <span
                style={{
                  fontFamily: "var(--m)",
                  fontSize: "11px",
                  padding: "3px 8px",
                  backgroundColor: "var(--bg-panel)",
                  border: "1px solid var(--ln)",
                  color: "var(--ink)",
                  letterSpacing: "0.05em",
                }}
              >
                BYTECODE VERIFIED ✓
              </span>
            </div>
          </div>

          {/* Terminal Address Box */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: "12px",
              padding: "16px 20px",
              backgroundColor: "var(--bg-panel)",
              border: "1px solid var(--ln)",
              fontFamily: "var(--m)",
              fontSize: "clamp(13px, 2.5vw, 16px)",
              color: "var(--ink)",
              wordBreak: "break-all",
            }}
          >
            <span className="font-mono">{HEPH_TOKEN_ADDRESS}</span>
            <button
              type="button"
              onClick={copyToClipboard}
              className="btn ghost"
              style={{
                minHeight: "38px",
                padding: "0 18px",
                fontSize: "12px",
                fontFamily: "var(--m)",
                cursor: "pointer",
                borderColor: copied ? "var(--hot)" : "var(--ln-strong)",
                color: copied ? "var(--hot)" : "var(--ink)",
                boxShadow: copied ? "3px 3px 0 var(--hot)" : "none",
                transition: "all 0.15s ease",
              }}
            >
              {copied ? "COPIED! ✓" : "COPY ADDRESS"}
            </button>
          </div>

          {/* Unified Action Buttons */}
          <div
            style={{
              display: "flex",
              gap: "12px",
              flexWrap: "wrap",
              marginTop: "24px",
              alignItems: "center",
            }}
          >
            <button
              type="button"
              onClick={handleAddToWallet}
              disabled={isAdding}
              className="btn ghost"
              style={{
                minHeight: "44px",
                padding: "0 22px",
                fontSize: "13px",
                fontFamily: "var(--m)",
                letterSpacing: "0.05em",
                cursor: isAdding ? "wait" : "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: "10px",
              }}
            >
              <WalletIcon size={18} />
              <span>{isAdding ? "CONNECTING WALLET..." : "ADD $HEPH TO WALLET"}</span>
            </button>

            <a
              href={`https://robinhoodchain.blockscout.com/address/${HEPH_TOKEN_ADDRESS}`}
              target="_blank"
              rel="noopener noreferrer"
              className="btn ghost"
              style={{
                minHeight: "44px",
                padding: "0 20px",
                fontSize: "13px",
                fontFamily: "var(--m)",
                letterSpacing: "0.05em",
                display: "inline-flex",
                alignItems: "center",
                gap: "6px",
              }}
            >
              VIEW ON BLOCKSCOUT ↗
            </a>

            <button
              type="button"
              onClick={() => setTokenListOpen((prev) => !prev)}
              className="btn ghost"
              style={{
                minHeight: "44px",
                padding: "0 20px",
                fontSize: "13px",
                fontFamily: "var(--m)",
                letterSpacing: "0.05em",
                display: "inline-flex",
                alignItems: "center",
                gap: "8px",
                borderColor: tokenListOpen ? "var(--hot)" : undefined,
                color: tokenListOpen ? "var(--hot)" : undefined,
                boxShadow: tokenListOpen ? "3px 3px 0 var(--hot)" : undefined,
              }}
            >
              <span>TOKEN LIST SCHEMA</span>
              <span style={{ fontSize: "10px" }}>{tokenListOpen ? "▲" : "▼"}</span>
            </button>
          </div>

          {/* Interactive Token List JSON Drawer */}
          {tokenListOpen && (
            <div
              style={{
                marginTop: "20px",
                backgroundColor: "var(--bg-panel)",
                border: "1px solid var(--ln)",
                animation: "fadeIn 0.2s ease-in-out",
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "10px 16px",
                  borderBottom: "1px solid var(--ln)",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "8px",
                    fontFamily: "var(--m)",
                    fontSize: "12px",
                    color: "var(--dim)",
                  }}
                >
                  <span style={{ color: "var(--hot)" }}>●</span>
                  <span>TOKENLIST.JSON · UNISWAP SCHEMA V1.0.0</span>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <button
                    type="button"
                    onClick={copyTokenList}
                    className="btn ghost"
                    style={{
                      minHeight: "32px",
                      padding: "0 12px",
                      fontSize: "11px",
                      fontFamily: "var(--m)",
                      borderColor: tokenListCopied ? "var(--hot)" : undefined,
                      color: tokenListCopied ? "var(--hot)" : undefined,
                    }}
                  >
                    {tokenListCopied ? "COPIED! ✓" : "COPY SCHEMA"}
                  </button>
                  <a
                    href="/tokenlist.json"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn ghost"
                    style={{
                      minHeight: "32px",
                      padding: "0 12px",
                      fontSize: "11px",
                      fontFamily: "var(--m)",
                    }}
                  >
                    RAW ENDPOINT ↗
                  </a>
                </div>
              </div>
              <pre
                style={{
                  margin: 0,
                  padding: "16px",
                  fontSize: "12px",
                  lineHeight: 1.5,
                  fontFamily: "var(--m)",
                  color: "var(--ink)",
                  overflowX: "auto",
                  maxHeight: "320px",
                }}
              >
                <code>{TOKEN_LIST_JSON}</code>
              </pre>
            </div>
          )}

          {watchStatus && (
            <div
              style={{
                marginTop: "16px",
                padding: "12px 16px",
                backgroundColor: "var(--bg-panel)",
                border: "1px solid var(--ln)",
                fontSize: "13px",
                fontFamily: "var(--m)",
                color: watchStatus.includes("Successfully") ? "var(--hot)" : "var(--mut)",
              }}
            >
              {watchStatus}
            </div>
          )}
        </div>

        {/* 2x2 Grid: On-Chain Specifications & Tokenomics Audit */}
        <div style={{ marginBottom: "36px" }}>
          <div className="cap" style={{ marginBottom: "14px" }}>
            ON-CHAIN SPECIFICATIONS & TOKENOMICS AUDIT
          </div>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(360px, 1fr))",
              gap: "20px",
            }}
          >
            {/* Card 1: Asset Identifier */}
            <div
              className="card"
              style={{
                padding: "24px",
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
              }}
            >
              <div>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    marginBottom: "12px",
                  }}
                >
                  <span className="cap">ASSET IDENTIFIER</span>
                  <span
                    style={{
                      fontFamily: "var(--m)",
                      fontSize: "11px",
                      padding: "2px 8px",
                      backgroundColor: "rgba(255, 90, 31, 0.1)",
                      border: "1px solid rgba(255, 90, 31, 0.3)",
                      color: "var(--hot)",
                    }}
                  >
                    CANONICAL ERC-20
                  </span>
                </div>
                <div
                  style={{
                    fontSize: "26px",
                    fontWeight: 800,
                    fontFamily: "var(--d)",
                    letterSpacing: "0.02em",
                    color: "var(--ink)",
                  }}
                >
                  HEPH AI <span className="hot">($HEPH)</span>
                </div>
              </div>
              <div
                style={{
                  marginTop: "18px",
                  borderTop: "1px solid var(--ln)",
                  paddingTop: "14px",
                  display: "flex",
                  flexDirection: "column",
                  gap: "6px",
                  fontSize: "12px",
                  fontFamily: "var(--m)",
                  color: "var(--mut)",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span>Decimals</span>
                  <span style={{ color: "var(--ink)", fontWeight: 500 }}>18 (Standard Wei)</span>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span>Network</span>
                  <span style={{ color: "var(--ink)", fontWeight: 500 }}>
                    Robinhood Chain (4663)
                  </span>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span>Pool Routing</span>
                  <span style={{ color: "var(--ink)", fontWeight: 500 }}>
                    Uniswap v4 Native Hook
                  </span>
                </div>
              </div>
            </div>

            {/* Card 2: Supply Integrity */}
            <div
              className="card"
              style={{
                padding: "24px",
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
              }}
            >
              <div>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    marginBottom: "12px",
                  }}
                >
                  <span className="cap">SUPPLY INTEGRITY</span>
                  <span
                    style={{
                      fontFamily: "var(--m)",
                      fontSize: "11px",
                      padding: "2px 8px",
                      backgroundColor: "var(--bg-panel)",
                      border: "1px solid var(--ln)",
                      color: "var(--ink)",
                    }}
                  >
                    HARD CAP ENFORCED
                  </span>
                </div>
                <div
                  style={{
                    fontSize: "26px",
                    fontWeight: 800,
                    fontFamily: "var(--d)",
                    letterSpacing: "0.02em",
                    color: "var(--ink)",
                  }}
                >
                  1,000,000,000 <span style={{ fontSize: "18px", color: "var(--dim)" }}>HEPH</span>
                </div>
              </div>
              <div
                style={{
                  marginTop: "18px",
                  borderTop: "1px solid var(--ln)",
                  paddingTop: "14px",
                  display: "flex",
                  flexDirection: "column",
                  gap: "6px",
                  fontSize: "12px",
                  fontFamily: "var(--m)",
                  color: "var(--mut)",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span>Minting Function</span>
                  <span style={{ color: "var(--ink)", fontWeight: 500 }}>
                    Omitted (Zero Minting in Bytecode)
                  </span>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span>Deflationary Sink</span>
                  <span style={{ color: "var(--ink)", fontWeight: 500 }}>
                    BurnVault Fee Buyback & Burn
                  </span>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span>Bytecode Proof</span>
                  <span style={{ color: "var(--ink)", fontWeight: 500 }}>
                    Fixed Constant totalSupply
                  </span>
                </div>
              </div>
            </div>

            {/* Card 3: Fee Policy */}
            <div
              className="card"
              style={{
                padding: "24px",
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
              }}
            >
              <div>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    marginBottom: "12px",
                  }}
                >
                  <span className="cap">TRANSACTION TAX POLICY</span>
                  <span
                    style={{
                      fontFamily: "var(--m)",
                      fontSize: "11px",
                      padding: "2px 8px",
                      backgroundColor: "rgba(255, 90, 31, 0.1)",
                      border: "1px solid rgba(255, 90, 31, 0.3)",
                      color: "var(--hot)",
                    }}
                  >
                    0.00% TAX
                  </span>
                </div>
                <div
                  style={{
                    fontSize: "26px",
                    fontWeight: 800,
                    fontFamily: "var(--d)",
                    letterSpacing: "0.02em",
                    color: "var(--hot)",
                  }}
                >
                  0.00% TRANSFER TAX
                </div>
              </div>
              <div
                style={{
                  marginTop: "18px",
                  borderTop: "1px solid var(--ln)",
                  paddingTop: "14px",
                  display: "flex",
                  flexDirection: "column",
                  gap: "6px",
                  fontSize: "12px",
                  fontFamily: "var(--m)",
                  color: "var(--mut)",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span>Transfer Fee</span>
                  <span style={{ color: "var(--ink)", fontWeight: 500 }}>
                    Zero Fee (Clean 1:1 Transfers)
                  </span>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span>Hidden Surcharges</span>
                  <span style={{ color: "var(--ink)", fontWeight: 500 }}>
                    None (Standard ERC-20 Logic)
                  </span>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span>Pool Swap Fee</span>
                  <span style={{ color: "var(--ink)", fontWeight: 500 }}>
                    0.05% - 0.30% (AMM Swaps Only)
                  </span>
                </div>
              </div>
            </div>

            {/* Card 4: Governance Architecture */}
            <div
              className="card"
              style={{
                padding: "24px",
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
              }}
            >
              <div>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    marginBottom: "12px",
                  }}
                >
                  <span className="cap">GOVERNANCE & CONTROLS</span>
                  <span
                    style={{
                      fontFamily: "var(--m)",
                      fontSize: "11px",
                      padding: "2px 8px",
                      backgroundColor: "var(--bg-panel)",
                      border: "1px solid var(--ln)",
                      color: "var(--ink)",
                    }}
                  >
                    FULLY DECENTRALIZED
                  </span>
                </div>
                <div
                  style={{
                    fontSize: "26px",
                    fontWeight: 800,
                    fontFamily: "var(--d)",
                    letterSpacing: "0.02em",
                    color: "var(--ink)",
                  }}
                >
                  OWNERLESS & IMMUTABLE
                </div>
              </div>
              <div
                style={{
                  marginTop: "18px",
                  borderTop: "1px solid var(--ln)",
                  paddingTop: "14px",
                  display: "flex",
                  flexDirection: "column",
                  gap: "6px",
                  fontSize: "12px",
                  fontFamily: "var(--m)",
                  color: "var(--mut)",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span>Admin Role</span>
                  <span style={{ color: "var(--ink)", fontWeight: 500 }}>
                    Renounced (No Owner Variable)
                  </span>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span>Blacklist / Freeze</span>
                  <span style={{ color: "var(--ink)", fontWeight: 500 }}>
                    None (Uncensorable Balances)
                  </span>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span>Contract Pausing</span>
                  <span style={{ color: "var(--ink)", fontWeight: 500 }}>
                    None (24/7/365 Non-Stoppable)
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Ecosystem Contract Separation (Architecture Ledger for Auditors & Scanners) */}
        <div
          className="card"
          style={{
            padding: "28px",
            marginBottom: "36px",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: "10px",
              marginBottom: "12px",
            }}
          >
            <div className="cap" style={{ letterSpacing: "0.08em" }}>
              ECOSYSTEM CONTRACT ARCHITECTURE (FOR AUDITORS & SCANNERS)
            </div>
            <span
              style={{
                fontFamily: "var(--m)",
                fontSize: "11px",
                padding: "2px 8px",
                backgroundColor: "var(--bg-panel)",
                border: "1px solid var(--ln)",
                color: "var(--dim)",
              }}
            >
              INDEPENDENT BYTECODE MODULES
            </span>
          </div>

          <p
            style={{ fontSize: "14px", color: "var(--mut)", lineHeight: 1.6, marginBottom: "22px" }}
          >
            Automated scanners often confuse the native $HEPH token with treasury or account
            abstraction modules. The architecture matrix below delineates the verified roles,
            ensuring auditors that the $HEPH token is pure, ownerless, and has no backdoor access to
            user funds:
          </p>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(420px, 1fr))",
              gap: "16px",
            }}
          >
            {ECOSYSTEM_CONTRACTS.map((contract) => {
              const isCopied = copiedContractId === contract.id;
              return (
                <div
                  key={contract.id}
                  style={{
                    backgroundColor: "var(--bg-panel)",
                    border: "1px solid var(--ln)",
                    padding: "18px 20px",
                    display: "flex",
                    flexDirection: "column",
                    justifyContent: "space-between",
                  }}
                >
                  <div>
                    {/* Header: Name and Governance Badge */}
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        flexWrap: "wrap",
                        gap: "8px",
                        marginBottom: "8px",
                      }}
                    >
                      <span
                        style={{
                          fontSize: "17px",
                          fontWeight: 700,
                          fontFamily: "var(--m)",
                          color: "var(--ink)",
                        }}
                      >
                        {contract.name}
                      </span>
                      <span
                        style={{
                          fontFamily: "var(--m)",
                          fontSize: "10px",
                          padding: "2px 6px",
                          border: "1px solid var(--ln-strong)",
                          color: "var(--dim)",
                          letterSpacing: "0.06em",
                        }}
                      >
                        {contract.badge}
                      </span>
                    </div>

                    {/* Role & Description */}
                    <div
                      className="cap hot"
                      style={{ fontSize: "11px", marginBottom: "6px", letterSpacing: "0.05em" }}
                    >
                      {contract.role}
                    </div>
                    <p
                      style={{
                        fontSize: "13px",
                        color: "var(--mut)",
                        lineHeight: 1.5,
                        margin: "0 0 12px 0",
                      }}
                    >
                      {contract.description}
                    </p>

                    {/* Scanner & Security Clarification */}
                    <div
                      style={{
                        fontSize: "12px",
                        fontFamily: "var(--m)",
                        padding: "8px 10px",
                        backgroundColor: "var(--bg)",
                        border: "1px solid var(--ln)",
                        color: "var(--dim)",
                        marginBottom: "14px",
                        lineHeight: 1.45,
                      }}
                    >
                      <span style={{ color: "var(--hot)", fontWeight: 600 }}>AUDITOR NOTE: </span>
                      {contract.securityNote}
                    </div>
                  </div>

                  {/* Address & Quick Actions */}
                  <div
                    style={{
                      borderTop: "1px solid var(--ln)",
                      paddingTop: "12px",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      flexWrap: "wrap",
                      gap: "8px",
                    }}
                  >
                    <code
                      style={{
                        fontFamily: "var(--m)",
                        fontSize: "12px",
                        color: "var(--ink)",
                        wordBreak: "break-all",
                      }}
                    >
                      {contract.address.slice(0, 10)}…{contract.address.slice(-8)}
                    </code>
                    <div style={{ display: "flex", gap: "6px" }}>
                      <button
                        type="button"
                        onClick={() => copyContractAddress(contract.address, contract.id)}
                        className="btn ghost"
                        style={{
                          minHeight: "28px",
                          padding: "0 10px",
                          fontSize: "11px",
                          fontFamily: "var(--m)",
                          borderColor: isCopied ? "var(--hot)" : undefined,
                          color: isCopied ? "var(--hot)" : undefined,
                        }}
                      >
                        {isCopied ? "COPIED! ✓" : "COPY"}
                      </button>
                      <a
                        href={`https://robinhoodchain.blockscout.com/address/${contract.address}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn ghost"
                        style={{
                          minHeight: "28px",
                          padding: "0 10px",
                          fontSize: "11px",
                          fontFamily: "var(--m)",
                        }}
                      >
                        EXPLORER ↗
                      </a>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Footer Links */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: "16px",
            borderTop: "1px solid var(--ln)",
            paddingTop: "24px",
          }}
        >
          <div className="cap">HEPH PROTOCOL · SIGNED ON THE CHIP. SETTLED ON THE CHAIN.</div>
          <div style={{ display: "flex", gap: "16px" }}>
            <Link href="/docs" className="cap hover:text-[var(--hot)]">
              DOCS
            </Link>
            <Link href="/stake" className="cap hover:text-[var(--hot)]">
              STAKE
            </Link>
            <Link href="/burn" className="cap hover:text-[var(--hot)]">
              BURN
            </Link>
            <a
              href="https://github.com/heph-fleet/heph"
              target="_blank"
              rel="noopener noreferrer"
              className="cap hover:text-[var(--hot)]"
            >
              GITHUB ↗
            </a>
            <a
              href="https://x.com/heph_ai"
              target="_blank"
              rel="noopener noreferrer"
              className="cap hover:text-[var(--hot)]"
            >
              X / TWITTER ↗
            </a>
            <a href="mailto:forge@hephfleet.tech" className="cap hover:text-[var(--hot)]">
              CONTACT ↗
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
