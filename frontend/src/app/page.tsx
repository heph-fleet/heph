"use client";

import { useEffect, useRef, useState, useMemo } from "react";
import Link from "next/link";
import { HEPH_DATA } from "@/lib/data";
import { KeyValue, AnimatedNumber, ScrambleText } from "@/components/ui/SharedUI";
import { SwarmFleet } from "@/components/ambient/SwarmFleet";
import { findContractAddress } from "@heph/shared/contracts";
import { getActiveChain, getExplorerBaseUrl } from "@heph/shared/chains";
import type { Address } from "viem";

const HOW_IT_WORKS = [
  {
    title: "A passport",
    desc: "Every machine gets a verifiable onchain identity, tied to the chip inside it.",
    note: "verifiable hardware ID · ERC-8004",
  },
  {
    title: "A wallet with limits",
    desc: "Daily and per-transaction caps, enforced by code. Limits the machine can't break.",
    note: "hard spending caps · Talos policy",
  },
  {
    title: "A kill switch",
    desc: "Freeze one machine or a whole fleet in a single transaction.",
    note: "instant fleet freeze · loss $0",
  },
  {
    title: "Zero ETH",
    desc: "Machines never hold gas. HEPH sponsors it and bills in USDG.",
    note: "gasless execution · USDG accounting",
  },
];

const IMAGINE_CASES = [
  {
    badge: "AUTONOMOUS CHARGING",
    title: "The robot that pays for its own charging.",
    desc: "It's 2 AM. A delivery robot rolls up to a dock with 12% battery and pays $0.80 in USDG on its own. No app, no card, no human awake.",
    tag: "Delivery Robot · $0.80 USDG",
  },
  {
    badge: "SELF-SUSTAINING DOCK",
    title: "The charger that runs like a business.",
    desc: "Every charge earns USDG into the charger's own wallet. It keeps $20 for operating costs and sweeps the rest to the owner's vault every day.",
    tag: "EV Charger · Daily Sweep",
  },
  {
    badge: "HARDWARE SECURITY",
    title: "The drone that got stolen.",
    desc: "The thief tries to drain it, but the drone can only spend $50 a day, and that limit lives onchain. The operator taps Kill Switch and the wallet freezes in one transaction. Loss: $0.",
    tag: "Security Drone · $0 Loss",
  },
];

const LORE_CARDS = [
  {
    sub: "The Forge",
    title: "Forge SDK",
    desc: "Device to wallet in one command. Keys are sealed in the secure element or TPM, never a plain file.",
    tag: "TS · PY · ROS2",
  },
  {
    sub: "Golden Maidens",
    title: "Machine Account",
    desc: "An ERC-4337 wallet per machine. The operator owns it. The device holds a capped, revocable session key.",
    tag: "ERC-4337 · ERC-8004",
  },
  {
    sub: "Talos",
    title: "Kill Switch",
    desc: "Freeze one machine or a whole fleet in one transaction. A hijacked robot cannot drain more than its policy.",
    tag: "$50/day cap · one tx",
  },
  {
    sub: "Fires of Etna",
    title: "Machine Pool",
    desc: "Where revenue is smelted into USDG for operating costs. Router-only, so only machines swap here.",
    tag: "Uniswap v4 · HephHook",
  },
];

const ARCH_PARTS = [
  {
    title: "Forge SDK",
    badge: "TS · PY · ROS2",
    desc: "Creates the machine key in the secure element or TPM, registers identity, signs swaps and payments.",
  },
  {
    title: "MachineRegistry",
    badge: "Identity",
    desc: "Maps machine to operator, device public key, hardware attestation hash, spend policy and reputation. ERC-8004 compatible.",
  },
  {
    title: "Machine Account",
    badge: "ERC-4337",
    desc: "The machine wallet. The operator is owner; the machine key is a capped session key. EntryPoint v0.7.",
  },
  {
    title: "HephPaymaster",
    badge: "Gas",
    desc: "Pays ETH gas for machines and bills in USDG, so a machine never holds ETH.",
  },
  {
    title: "HephHook",
    badge: "Guard",
    desc: "Gate, Talos policy, kill switch, tier fee and protocol fee on every machine swap. Immutable.",
  },
  {
    title: "HephRouter",
    badge: "Only door",
    desc: "The only router allowed in the machine pool. It forwards the signed hookData. The pool is not publicly routed, by design.",
  },
  {
    title: "HEPH Facilitator",
    badge: "HTTP 402",
    desc: "x402-style service: docks, APIs and data providers get USDG from machines. Falls back to ERC-4337 UserOp + paymaster if USDG lacks EIP-3009.",
  },
  {
    title: "SurplusSweeper",
    badge: "Optional",
    desc: "Revenue above the operating reserve moves to a USDG vault. The operator sets the threshold.",
  },
];

const RULES = [
  {
    title: "Machine Gate",
    subtitle: "Only registered machines get in.",
    desc: "Every swap is signed on the machine's own chip and checked against the registry.",
  },
  {
    title: "Talos Policy",
    subtitle: "Limits the machine can't break.",
    desc: "Per-transaction and daily caps. Example: a delivery robot capped at $50 a day.",
  },
  {
    title: "Kill Switch",
    subtitle: "One tap stops everything.",
    desc: "The operator or a guardian freezes one machine or a whole fleet.",
  },
  {
    title: "Forge Tier",
    subtitle: "Good machines pay less.",
    desc: "Fees drop as reputation grows: Bronze 0.30%, Silver 0.15%, Gold 0.05%.",
  },
];

const TOKEN_CARDS = [
  {
    title: "Pons V2",
    badge: "Mechanics",
    desc: "Bonding curve first, then it graduates to a permanently locked Uniswap v4 pool. 1% fee per trade, 30% to Pons, paid in the pair asset.",
  },
  {
    title: "Pair",
    badge: "USDG",
    desc: "Machines live on stablecoins and the treasury needs USDG for the paymaster.",
  },
  {
    title: "Opening buy",
    badge: "Launch-and-buy",
    desc: "Done in one transaction with the amount announced.",
  },
  {
    title: "Creator tax",
    badge: "+0%",
    desc: "No extra creator tax on top of the Pons fee.",
  },
  {
    title: "Buyback",
    badge: "Own splitter",
    desc: "Pons built-in buyback is locked for 5 years and not burned, so HEPH uses its own CreatorFeeSplitter.",
  },
  {
    title: "BurnVault",
    badge: "30% + 20%",
    desc: "30% of Pons creator fee and 20% of HEPH protocol revenue. Each burn emits Forged(uint256) and shows as an ember.",
  },
  {
    title: "Stake",
    badge: "Gold tier",
    desc: "Staking $HEPH unlocks the 0.05% fee for every machine in the fleet.",
  },
  {
    title: "Slashing",
    badge: "Trust bond",
    desc: "The stake is cut if a machine sends fake data or breaks policy.",
  },
  {
    title: "Status",
    badge: "Live on Pons V2",
    desc: "Official contract: 0x3B6E95B2eD4976F54Cdf551468D9c8f1E132e9a4. Deployed and active on Robinhood Chain Mainnet.",
  },
];

const ROADMAP = [
  {
    week: "WK 01-02",
    title: "Pilot hunt",
    desc: "Interview 5-10 fleet operators, pick one niche",
    active: true,
  },
  {
    week: "WK 03-05",
    title: "Core contracts",
    desc: "Registry, Machine Account + paymaster, hook and router on testnet 46630",
    active: false,
  },
  {
    week: "WK 06-07",
    title: "Forge SDK",
    desc: "TypeScript first, Facilitator for charging",
    active: false,
  },
  {
    week: "WK 08-09",
    title: "Audit + pilot",
    desc: "Audit hook, router, registry. 10-50 partner machines on mainnet, tight caps",
    active: false,
  },
  {
    week: "WK 10",
    title: "$HEPH launch",
    desc: "Pons V2 (USDG pair), splitter and BurnVault",
    active: true,
  },
  {
    week: "WK 11+",
    title: "Scale",
    desc: "Fleet Pro, Gold staking, peaq identity",
    active: false,
  },
];

export default function HomePage() {
  // $HEPH Contract Address Resolution & Copy State (Option 1)
  const [copied, setCopied] = useState(false);
  const activeChain = useMemo(() => getActiveChain(), []);
  const hephTokenAddress = useMemo(() => {
    return (
      (process.env.NEXT_PUBLIC_HEPH_TOKEN_ADDRESS as Address | undefined) ||
      findContractAddress(activeChain.id, "HEPH") ||
      findContractAddress(4663, "HEPH") ||
      findContractAddress(46630, "HEPH") ||
      ""
    );
  }, [activeChain.id]);

  const isMainnet = activeChain.id === 4663;
  const chainBadgeText = `■ ${activeChain.name.toUpperCase()} · ${isMainnet ? "MAINNET 4663 · PRODUCTION STAGE 1" : "TESTNET 46630 · BUILD PHASE"}`;

  const hasCA = Boolean(hephTokenAddress && hephTokenAddress.startsWith("0x"));
  const displayAddress = hasCA ? hephTokenAddress : "TBA (LAUNCH WK 10)";

  const explorerBaseUrl = getExplorerBaseUrl(activeChain.id);
  const explorerUrl = hasCA ? `${explorerBaseUrl}/token/${hephTokenAddress}` : undefined;

  const handleCopy = () => {
    if (!hasCA) return;
    navigator.clipboard.writeText(hephTokenAddress);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  // Calculator state
  const [calcTier, setCalcTier] = useState<"Bronze" | "Silver" | "Gold">("Bronze");
  const [calcFleet, setCalcFleet] = useState<number>(100);
  const [calcPro, setCalcPro] = useState<boolean>(true);

  // Architecture accordion state
  const [archOpen, setArchOpen] = useState<boolean>(false);

  // Scroll story state
  const forgeRef = useRef<HTMLElement>(null);
  const loreRef = useRef<HTMLElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);

  const [activeStep, setActiveStep] = useState(0);

  useEffect(() => {
    let animId: number;
    const forgeEl = forgeRef.current;
    const loreEl = loreRef.current;
    const trackEl = trackRef.current;

    const clamp = (v: number) => Math.max(0, Math.min(1, v));
    const prog = (el: HTMLElement) => {
      const r = el.getBoundingClientRect();
      return clamp(-(r.top - 64) / (r.height - window.innerHeight + 64));
    };

    const handleFrame = () => {
      const win = window as unknown as { HEPH?: { f: number; enter: number; after: number } };
      if (!win.HEPH) win.HEPH = { f: 0, enter: 0, after: 0 };

      if (forgeEl) {
        const fr = forgeEl.getBoundingClientRect();
        const p = prog(forgeEl);
        const idx = Math.min(HOW_IT_WORKS.length - 1, Math.floor(p * HOW_IT_WORKS.length));

        win.HEPH.f = p;
        win.HEPH.enter = clamp(1 - fr.top / window.innerHeight);
        win.HEPH.after = clamp(1 - fr.bottom / window.innerHeight);
        forgeEl.style.setProperty("--p", String(p));

        setActiveStep((prev) => (prev !== idx ? idx : prev));
      }

      if (loreEl && trackEl) {
        const pLore = prog(loreEl);
        const maxScroll = Math.max(0, trackEl.scrollWidth - window.innerWidth);
        trackEl.style.transform = `translateX(${-pLore * maxScroll}px)`;
      }

      animId = requestAnimationFrame(handleFrame);
    };

    animId = requestAnimationFrame(handleFrame);
    return () => cancelAnimationFrame(animId);
  }, []);

  // Fleet Calculator Math
  const feeRate = HEPH_DATA.fee[calcTier];
  const swapVolume = calcFleet * 1500;
  const lpFee = swapVolume * feeRate;
  const protocolFee = swapVolume * HEPH_DATA.protocol;
  const sdkFee = calcFleet * HEPH_DATA.sdk;
  const facilitatorFee = calcFleet * 300 * HEPH_DATA.facil;
  const proFee = calcPro ? HEPH_DATA.pro : 0;
  const regFee = calcFleet * HEPH_DATA.reg;
  const monthlyTotal = lpFee + protocolFee + sdkFee + facilitatorFee + proFee;

  const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

  return (
    <main id="v-index" className="view on">
      {/* Native DOM Swarm Build Engine (Zero-Blur) */}
      <SwarmFleet />

      {/* Top Hero Section */}
      <section id="top" className="grid swarm-target" data-swarm-stage="hero-frame">
        <div className="wrap">
          <div className="hud">
            <span className="swarm-target" data-swarm-stage="hero-item">
              SYS://HEPH.FORGE
            </span>
            <span
              className="swarm-target"
              data-swarm-stage="hero-item"
              style={{ color: "var(--hot)" }}
            >
              {chainBadgeText}
            </span>
            <span className="swarm-target" data-swarm-stage="hero-item">
              LAT 37.75°N · ETNA
            </span>
          </div>

          <div className="hero">
            <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
              <span className="tag swarm-target" data-swarm-stage="hero-item">
                PHYSICAL AI · ROBINHOOD CHAIN
              </span>
              <h1 className="swarm-target" data-swarm-stage="hero-item">
                Forged
                <br />
                for{" "}
                <span className="hot">
                  <ScrambleText text="machines." delay={700} />
                </span>
              </h1>
              <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                <h2
                  className="swarm-target"
                  data-swarm-stage="hero-item"
                  style={{
                    font: "900 clamp(24px, 3.5vw, 38px) var(--d)",
                    textTransform: "uppercase",
                    letterSpacing: "-0.02em",
                    margin: 0,
                    color: "var(--ink)",
                  }}
                >
                  Money for Physical AI.
                </h2>
                <p
                  className="swarm-target"
                  data-swarm-stage="hero-item"
                  style={{
                    margin: 0,
                    fontSize: "18px",
                    color: "var(--mut)",
                    maxWidth: "520px",
                    lineHeight: 1.5,
                  }}
                >
                  The first DePIN infrastructure on Robinhood Chain. Imagine your robot, drone, or
                  EV charger with its own wallet: earning, paying, and never overspending.
                </p>
              </div>

              <div style={{ display: "flex", flexWrap: "wrap", gap: "14px", alignItems: "center" }}>
                <Link className="btn swarm-target" data-swarm-stage="hero-item" href="/pilot">
                  Apply for pilot &rarr;
                </Link>
                <a className="btn ghost swarm-target" data-swarm-stage="hero-item" href="#problem">
                  See how it works
                </a>
              </div>

              <div
                className="swarm-target"
                data-swarm-stage="hero-item"
                style={{
                  fontSize: "12px",
                  color: "var(--mut)",
                  fontFamily: "var(--m)",
                  letterSpacing: "0.06em",
                  textTransform: "uppercase",
                }}
              >
                Signed on the chip. Settled on the chain.
              </div>

              {/* Minimalist Technical CA Bar (Option 1 - Zero Dot / Responsive) */}
              <div
                className="hero-ca-bar swarm-target"
                data-swarm-stage="hero-item"
                title={
                  hasCA
                    ? `Official $HEPH Token Contract: ${hephTokenAddress}`
                    : "Contract Address will be published upon launch"
                }
              >
                <div className="hero-ca-left">
                  <span className="hero-ca-label">$HEPH · CA:</span>
                  <span className="hero-ca-address">{displayAddress}</span>
                </div>
                <div className="hero-ca-actions">
                  {hasCA ? (
                    <>
                      <button
                        type="button"
                        className={`hero-ca-btn ${copied ? "copied" : ""}`}
                        onClick={handleCopy}
                        aria-label="Copy $HEPH contract address"
                      >
                        {copied ? "COPIED!" : "COPY"}
                      </button>
                      {explorerUrl && (
                        <a
                          href={explorerUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="hero-ca-btn"
                          aria-label="View $HEPH on block explorer"
                        >
                          EXPLORER ↗
                        </a>
                      )}
                    </>
                  ) : (
                    <Link href="/stake" className="hero-ca-btn" aria-label="View $HEPH tokenomics">
                      PONS V2 ↗
                    </Link>
                  )}
                </div>
              </div>
            </div>

            {/* 3D Molten Core Anchor Target for Swarm Calibration */}
            <div
              id="hero-3d-target"
              className="swarm-target hero-3d-anchor"
              data-swarm-stage="hero-core"
              aria-hidden="true"
            />
          </div>
        </div>
      </section>

      {/* Marquee Ticker */}
      <div className="mq swarm-target" data-swarm-stage="scroll-content" aria-hidden="true">
        <div>
          EARN ✦ PAY ✦ LIMIT ✦ FREEZE ✦ BURN ✦ EARN ✦ PAY ✦ LIMIT ✦ FREEZE ✦ BURN ✦ EARN ✦ PAY ✦
          LIMIT ✦ FREEZE ✦ BURN ✦ EARN ✦ PAY ✦ LIMIT ✦ FREEZE ✦ BURN ✦ EARN ✦ PAY ✦ LIMIT ✦ FREEZE ✦
          BURN ✦ EARN ✦ PAY ✦ LIMIT ✦ FREEZE ✦ BURN ✦ EARN ✦ PAY ✦ LIMIT ✦ FREEZE ✦ BURN ✦ EARN ✦
          PAY ✦ LIMIT ✦ FREEZE ✦ BURN ✦ EARN ✦ PAY ✦ LIMIT ✦ FREEZE ✦ BURN ✦ EARN ✦ PAY ✦ LIMIT ✦
          FREEZE ✦ BURN ✦ EARN ✦ PAY ✦ LIMIT ✦ FREEZE ✦ BURN ✦ EARN ✦ PAY ✦ LIMIT ✦ FREEZE ✦ BURN
          ✦{" "}
        </div>
      </div>

      {/* The Problem Section */}
      <section id="problem" className="sec">
        <div className="wrap">
          <div className="cap swarm-target" style={{ marginBottom: "16px" }}>
            THE PROBLEM
          </div>
          <h2 className="swarm-target" style={{ maxWidth: "800px" }}>
            Machines earn money.
            <br />
            <span className="hot">They can&apos;t hold it safely.</span>
          </h2>
          <p className="lead swarm-target" style={{ marginTop: "20px", maxWidth: "760px" }}>
            Robots, drones, and chargers are starting to get paid for real work. But a private key
            inside a machine on a public street is one theft away from an empty wallet. Normal
            wallets have no limits, so one hack can drain a whole fleet.
          </p>
          <div
            className="swarm-target"
            data-swarm-card="problem-contrast"
            style={{
              marginTop: "36px",
              borderTop: "1px solid var(--line)",
              paddingTop: "24px",
              maxWidth: "760px",
            }}
          >
            <div className="cap" style={{ color: "var(--hot)", marginBottom: "8px" }}>
              THE PHYSICAL REALITY
            </div>
            <div
              style={{
                font: "900 clamp(22px, 3.2vw, 34px) var(--d)",
                textTransform: "uppercase",
                lineHeight: 1.25,
                letterSpacing: "-0.01em",
              }}
            >
              Agents live in the cloud. Machines live on the street.
              <br />
              <span className="hot">They need a different kind of wallet.</span>
            </div>
          </div>
        </div>
      </section>

      {/* Imagine Section (Use Cases) */}
      <section id="imagine" className="sec">
        <div className="wrap">
          <div style={{ marginBottom: "28px" }}>
            <div className="cap swarm-target" style={{ marginBottom: "8px" }}>
              USE CASES
            </div>
            <h2 className="swarm-target">Imagine.</h2>
          </div>
          <div className="g" id="im">
            {IMAGINE_CASES.map((item, idx) => (
              <article
                key={idx}
                className="card swarm-target"
                data-swarm-card={`imagine-${idx}`}
                data-tilt
              >
                <div className="cap swarm-target" data-swarm-parent={`imagine-${idx}`}>
                  {item.badge}
                </div>
                <b
                  className="swarm-target"
                  data-swarm-parent={`imagine-${idx}`}
                  style={{ display: "block", fontSize: "19px", margin: "10px 0" }}
                >
                  {item.title}
                </b>
                <p className="swarm-target" data-swarm-parent={`imagine-${idx}`}>
                  {item.desc}
                </p>
                <em
                  className="swarm-target"
                  data-swarm-parent={`imagine-${idx}`}
                  style={{
                    display: "block",
                    marginTop: "14px",
                    fontStyle: "normal",
                    color: "var(--hot)",
                    fontSize: "12px",
                    fontFamily: "var(--m)",
                    letterSpacing: "0.05em",
                    textTransform: "uppercase",
                  }}
                >
                  {item.tag}
                </em>
              </article>
            ))}
          </div>
          <p className="cap swarm-target" style={{ marginTop: "24px", maxWidth: "680px" }}>
            Illustrative examples. Our first pilot fleets are onboarding now.
          </p>
        </div>
      </section>

      {/* How It Works Scroll Story Section */}
      <section id="forge" ref={forgeRef} className="tall" style={{ height: "450vh" }}>
        <div className="stick">
          <div className="wrap" style={{ width: "100%" }}>
            <div style={{ marginBottom: "24px" }}>
              <div className="cap swarm-target">HOW IT WORKS</div>
              <h2 className="swarm-target" style={{ margin: "6px 0 10px" }}>
                A corporate card
                <br />
                <span className="hot">for every machine.</span>
              </h2>
              <p className="lead swarm-target" style={{ margin: 0, maxWidth: "640px" }}>
                The operator issues it. The machine spends within hard limits. If anything goes
                wrong, one tap freezes it.
              </p>
            </div>
            <div className="txt" aria-live="polite">
              <span className="k swarm-target" id="pk">
                PILLAR 0{activeStep + 1} OF 04
              </span>
              <h3 className="swarm-target" id="pt">
                <ScrambleText key={activeStep} text={HOW_IT_WORKS[activeStep].title} delay={0} />
              </h3>
              <p className="swarm-target" id="pp">
                {HOW_IT_WORKS[activeStep].desc}
              </p>
              <span className="cap" id="pn" style={{ display: "inline-block", marginTop: "12px" }}>
                {HOW_IT_WORKS[activeStep].note}
              </span>
              <div className="bar">
                <i />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Four Rules Section */}
      <section id="rules" className="sec">
        <div className="wrap">
          <div style={{ marginBottom: "20px" }}>
            <div className="cap swarm-target" style={{ marginBottom: "8px" }}>
              ENFORCEMENT
            </div>
            <h2 className="swarm-target">
              Four rules.
              <br />
              <span className="hot">Any fail reverts.</span>
            </h2>
          </div>
          <div className="g" id="rl">
            {RULES.map((rule, idx) => (
              <article
                key={idx}
                className="card swarm-target"
                data-swarm-card={`rule-${idx}`}
                data-tilt
              >
                <div className="cap swarm-target" data-swarm-parent={`rule-${idx}`}>
                  {rule.title}
                </div>
                <b
                  className="swarm-target"
                  data-swarm-parent={`rule-${idx}`}
                  style={{ display: "block", fontSize: "18px", margin: "6px 0 8px" }}
                >
                  {rule.subtitle}
                </b>
                <p className="swarm-target" data-swarm-parent={`rule-${idx}`}>
                  {rule.desc}
                </p>
              </article>
            ))}
          </div>
          <p className="cap swarm-target" style={{ marginTop: "20px", maxWidth: "780px" }}>
            HephHook is immutable. Tier and protocol-fee parameters are hardcoded. Only registry
            data (machine policy, frozen status) can change, and operators control it, not the HEPH
            team. The 0.05% protocol fee is taken in the hook, separate from the LP fee, and goes to
            the HEPH treasury (20% to BurnVault).
          </p>
        </div>
      </section>

      {/* Machine Passport Preview Section */}
      <section id="identity" className="sec">
        <div className="wrap split2">
          <div>
            <div style={{ marginBottom: "20px" }}>
              <div className="cap swarm-target" style={{ marginBottom: "8px" }}>
                ON-CHAIN IDENTITY
              </div>
              <h2 className="swarm-target">
                Every machine
                <br />
                <span className="hot">gets papers.</span>
              </h2>
              <p className="lead swarm-target" style={{ marginTop: "20px" }}>
                Who built it, who owns it, and how it has behaved. Public, and readable without a
                wallet.
              </p>
            </div>
            <div id="pl" className="swarm-target">
              <KeyValue
                items={[
                  ["KEY STORAGE", "SECURE ELEMENT / TPM"],
                  ["IDENTITY STANDARD", "ERC-8004 · MACHINE IDENTITY"],
                  ["REVOCATION", "OPERATOR, ANYTIME"],
                ]}
              />
            </div>
            <Link className="btn swarm-target" style={{ marginTop: "24px" }} href="/passport">
              Open a full Passport
            </Link>
          </div>

          <div id="pc">
            <Link
              href="/passport/heph-ref-001"
              style={{ textDecoration: "none", color: "inherit", display: "block" }}
            >
              <div className="card swarm-target" data-swarm-card="passport-preview" data-tilt>
                <div
                  className="cap swarm-target"
                  data-swarm-parent="passport-preview"
                  style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}
                >
                  <span>HEPH · REFERENCE PASSPORT</span>
                  <span className="badge ok" style={{ fontSize: "10px", padding: "2px 6px" }}>
                    ACTIVE
                  </span>
                </div>
                <div
                  className="t-Bronze swarm-target"
                  data-swarm-parent="passport-preview"
                  style={{ font: "900 24px var(--d)", marginTop: "10px" }}
                >
                  BRONZE · REFERENCE DEVICE
                </div>
                <div
                  className="swarm-target passport-preview-id"
                  data-swarm-parent="passport-preview"
                >
                  HEPH-REF-001
                </div>
                <div
                  className="cap swarm-target"
                  data-swarm-parent="passport-preview"
                  style={{ marginBottom: "12px" }}
                >
                  0x3052…2c86 · Delivery Robot · Robinhood Chain
                </div>
                <div className="swarm-target" data-swarm-parent="passport-preview">
                  <KeyValue
                    items={[
                      ["DAILY CAP", "50.00 USDG"],
                      ["PER-TX CAP", "10.00 USDG"],
                      ["RESERVE SWEPT", "5.00 USDG TO VAULT"],
                      ["LAST ACTIVITY", "0.80 USDG · OPERATOR-SUBMITTED"],
                      ["HARDWARE ATTESTATION", "SOFTWARE KEY (UNATTESTED)"],
                      ["ENFORCEMENT", "ONCHAIN POLICY DECLARED"],
                    ]}
                  />
                </div>
                <div
                  className="cap swarm-target"
                  data-swarm-parent="passport-preview"
                  style={{
                    marginTop: "12px",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    color: "var(--hot)",
                    fontWeight: 700,
                  }}
                >
                  <span>LIVE ONCHAIN DATA</span>
                  <span>VIEW PASSPORT →</span>
                </div>
              </div>
            </Link>
          </div>
        </div>
      </section>

      {/* Tiers & Fee Estimator Section */}
      <section id="tiers" className="sec">
        <div className="wrap">
          <div style={{ marginBottom: "20px" }}>
            <div className="cap swarm-target" style={{ marginBottom: "8px" }}>
              REPUTATION TIERS
            </div>
            <h2 className="swarm-target">
              Reputation
              <br />
              <span className="hot">cools the fee.</span>
            </h2>
            <p className="lead swarm-target" style={{ marginTop: "16px", maxWidth: "680px" }}>
              A credit score for robots. Good machines get cheaper money.
            </p>
          </div>

          <div className="tiers">
            <div className="swarm-target" data-swarm-card="tier-bronze">
              <div className="cap t-Bronze swarm-target" data-swarm-parent="tier-bronze">
                BRONZE · new machine, basic attestation
              </div>
              <div className="big swarm-target" data-swarm-parent="tier-bronze">
                <AnimatedNumber to={0.3} decimals={2} />%
              </div>
            </div>
            <div className="swarm-target" data-swarm-card="tier-silver">
              <div className="cap t-Silver swarm-target" data-swarm-parent="tier-silver">
                SILVER · 30 days, active weekly, zero violations
              </div>
              <div className="big swarm-target" data-swarm-parent="tier-silver">
                <AnimatedNumber to={0.15} decimals={2} />%
              </div>
            </div>
            <div className="swarm-target" data-swarm-card="tier-gold">
              <div className="cap t-Gold swarm-target" data-swarm-parent="tier-gold">
                GOLD · hardware attestation, 90 days, staked $HEPH
              </div>
              <div className="big hot swarm-target" data-swarm-parent="tier-gold">
                <AnimatedNumber to={0.05} decimals={2} />%
              </div>
            </div>
          </div>

          {/* Physical On-Chain Stats Band */}
          <div className="tiers" style={{ marginTop: "24px" }}>
            <div className="swarm-target" data-swarm-card="stat-eth">
              <div className="big swarm-target" data-swarm-parent="stat-eth">
                0 ETH
              </div>
              <div className="cap swarm-target" data-swarm-parent="stat-eth">
                held by any machine · gas is sponsored
              </div>
            </div>
            <div className="swarm-target" data-swarm-card="stat-freeze">
              <div className="big swarm-target" data-swarm-parent="stat-freeze">
                1 tx
              </div>
              <div className="cap swarm-target" data-swarm-parent="stat-freeze">
                to freeze a whole fleet onchain
              </div>
            </div>
            <div className="swarm-target" data-swarm-card="stat-reg">
              <div className="big hot swarm-target" data-swarm-parent="stat-reg">
                $2
              </div>
              <div className="cap swarm-target" data-swarm-parent="stat-reg">
                one-time fee to register a machine
              </div>
            </div>
          </div>

          <p className="cap swarm-target" style={{ marginTop: "14px" }}>
            Contract-enforced metrics: machines never hold ETH balances, emergency freezes execute
            in a single transaction, and initial on-chain registration is fixed at $2.
          </p>

          {/* Interactive Fleet Cost Estimator */}
          <div
            className="card swarm-target"
            id="calc"
            data-swarm-card="calc-card"
            style={{ marginTop: "32px" }}
          >
            <div className="cap swarm-target" data-swarm-parent="calc-card">
              FLEET COST ESTIMATOR · 30 DAYS · ASSUMES $50 SWAPPED AND $10 PAID PER MACHINE PER DAY
            </div>
            <div className="pills swarm-target" data-swarm-parent="calc-card">
              {(["Bronze", "Silver", "Gold"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  className="pill"
                  aria-pressed={calcTier === t}
                  onClick={() => setCalcTier(t)}
                >
                  {t}
                </button>
              ))}
            </div>
            <div className="pills swarm-target" data-swarm-parent="calc-card">
              {[10, 100, 1000].map((n) => (
                <button
                  key={n}
                  type="button"
                  className="pill"
                  aria-pressed={calcFleet === n}
                  onClick={() => setCalcFleet(n)}
                >
                  {n}
                </button>
              ))}
              <button
                type="button"
                className="pill"
                aria-pressed={calcPro}
                onClick={() => setCalcPro(!calcPro)}
              >
                Fleet Pro $99
              </button>
            </div>
            <div className="swarm-target" data-swarm-parent="calc-card">
              <KeyValue
                items={[
                  ["Swap volume", usd(swapVolume)],
                  [`LP fee ${(feeRate * 100).toFixed(2)}% (to liquidity providers)`, usd(lpFee)],
                  ["Protocol fee 0.05%", usd(protocolFee)],
                  [`Forge SDK $1 / device`, usd(sdkFee)],
                  ["Facilitator 0.1%", usd(facilitatorFee)],
                  ["Fleet Pro", usd(proFee)],
                  ["One-time registration $2 / device (one-time setup)", usd(regFee)],
                ]}
              />
            </div>
            <div
              className="big hot swarm-target"
              data-swarm-parent="calc-card"
              style={{
                marginTop: "12px",
                display: "flex",
                alignItems: "baseline",
                justifyContent: "space-between",
                flexWrap: "wrap",
                gap: "8px",
              }}
            >
              <div>
                {usd(monthlyTotal)}
                <span className="cap"> / month recurring</span>
              </div>
              <div
                style={{
                  fontSize: "14px",
                  color: "var(--mut)",
                  fontFamily: "var(--m)",
                  fontWeight: 500,
                }}
              >
                + {usd(regFee)} one-time setup
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Pricing / Business Model Section */}
      <section id="pricing" className="sec">
        <div className="wrap">
          <div style={{ marginBottom: "20px" }}>
            <div className="cap swarm-target" style={{ marginBottom: "8px" }}>
              BUSINESS MODEL
            </div>
            <h2 className="swarm-target">
              A toll road
              <br />
              <span className="hot">for machine transactions.</span>
            </h2>
            <p className="lead swarm-target" style={{ marginTop: "20px", maxWidth: "680px" }}>
              Every machine that joins pays a little. Every transaction it makes pays a little more.
              More machines working means more fees.
            </p>
          </div>
          <div className="g" id="pr">
            {HEPH_DATA.prices.map((p, idx) => (
              <article
                key={idx}
                className="card swarm-target"
                data-swarm-card={`price-${idx}`}
                data-tilt
              >
                <div className="cap swarm-target" data-swarm-parent={`price-${idx}`}>
                  {p[0]}
                </div>
                <div className="price swarm-target" data-swarm-parent={`price-${idx}`}>
                  {p[1]}
                  <small>{p[2]}</small>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* Tokenomics Section */}
      <section id="token" className="sec">
        <div className="wrap">
          <div style={{ marginBottom: "20px" }}>
            <div className="cap swarm-target" style={{ marginBottom: "8px" }}>
              TOKENOMICS
            </div>
            <h2 className="swarm-target">
              Staked as trust.
              <br />
              <span className="hot">Burned as fuel.</span>
            </h2>
            <p className="lead swarm-target" style={{ marginTop: "20px", maxWidth: "700px" }}>
              Real fees from real machines, flowing into burn. $HEPH launches on Pons V2, paired
              with USDG. Operators stake it to unlock Gold for a whole fleet. Fake data or policy
              abuse gets the stake slashed.
            </p>
          </div>
          <div className="g" id="tk">
            {TOKEN_CARDS.map((card, idx) => {
              const isStatus = card.title === "Status";
              const badge = isStatus && hasCA ? "LIVE ON PONS V2" : card.badge;
              const desc =
                isStatus && hasCA
                  ? `Contract address: ${hephTokenAddress}. Verified on Robinhood Chain.`
                  : card.desc;
              return (
                <article
                  key={idx}
                  className="card swarm-target"
                  data-swarm-card={`token-${idx}`}
                  data-tilt
                >
                  <div className="cap swarm-target" data-swarm-parent={`token-${idx}`}>
                    {badge}
                  </div>
                  <b className="swarm-target" data-swarm-parent={`token-${idx}`}>
                    {card.title}
                  </b>
                  <p className="swarm-target" data-swarm-parent={`token-${idx}`}>
                    {desc}
                  </p>
                </article>
              );
            })}
          </div>
          <p className="cap swarm-target" style={{ marginTop: "20px", maxWidth: "680px" }}>
            Not financial advice. $HEPH is a utility and trust-bond token for machine fleets; it can
            lose value. Check the Pons V2 audit status before any launch participation.
          </p>
          <div style={{ display: "flex", gap: "12px", flexWrap: "wrap", marginTop: "16px" }}>
            <Link className="btn hot swarm-target" href="/token">
              Official $HEPH Token
            </Link>
            <Link className="btn ghost swarm-target" href="/stake">
              Open staking
            </Link>
            <Link className="btn ghost swarm-target" href="/burn">
              Burn Tracker
            </Link>
          </div>
        </div>
      </section>

      {/* Horizontal Lore Track Section (Positioned Below Tokenomics) */}
      <section id="lore" ref={loreRef} className="tall" style={{ height: "170vh" }}>
        <div
          className="stick"
          style={{
            flexDirection: "column",
            alignItems: "flex-start",
            justifyContent: "center",
            gap: "28px",
          }}
        >
          <div className="wrap" style={{ width: "100%" }}>
            <div className="cap swarm-target" style={{ marginBottom: "8px" }}>
              HEPH - Hook for Embodied Physical Hardware
            </div>
            <h2 className="swarm-target">
              Every myth
              <br />
              <span className="hot">is a part.</span>
            </h2>
            <p
              className="cap swarm-target"
              style={{ maxWidth: "680px", marginTop: "10px", fontSize: "15px", lineHeight: 1.6 }}
            >
              Hephaestus forged the first machines. HEPH gives them a wallet. Hephaestus, the Greek
              smith god, forged the first automatons: golden maidens that moved and thought, and
              Talos, the bronze guardian of Crete. Each myth maps to a HEPH component.
            </p>
          </div>
          <div className="track" id="track" ref={trackRef}>
            {LORE_CARDS.map((card, idx) => (
              <article
                key={idx}
                className="card lore swarm-target"
                data-swarm-card={`lore-${idx}`}
                data-tilt
              >
                <div>
                  <small className="swarm-target" data-swarm-parent={`lore-${idx}`}>
                    {card.sub}
                  </small>
                  <b className="swarm-target" data-swarm-parent={`lore-${idx}`}>
                    {card.title}
                  </b>
                </div>
                <p className="swarm-target" data-swarm-parent={`lore-${idx}`}>
                  {card.desc}
                </p>
                <em className="swarm-target" data-swarm-parent={`lore-${idx}`}>
                  {card.tag}
                </em>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* Architecture Grid Section (Developer Accordion) */}
      <section id="arch" className="sec">
        <div className="wrap">
          <div
            className="card swarm-target"
            data-swarm-card="arch-accordion"
            style={{ padding: "28px" }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                cursor: "pointer",
                userSelect: "none",
                flexWrap: "wrap",
                gap: "16px",
              }}
              onClick={() => setArchOpen(!archOpen)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setArchOpen(!archOpen);
                }
              }}
              aria-expanded={archOpen}
            >
              <div>
                <div className="cap" style={{ color: "var(--hot)", marginBottom: "4px" }}>
                  FOR DEVELOPERS · ARCHITECTURE
                </div>
                <h3 style={{ margin: 0, font: "900 28px var(--d)", textTransform: "uppercase" }}>
                  Eight parts. One machine.
                </h3>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
                <Link
                  href="/docs"
                  className="hero-ca-btn"
                  style={{
                    height: "32px",
                    display: "inline-flex",
                    alignItems: "center",
                    padding: "0 14px",
                    letterSpacing: "0.06em",
                    fontSize: "12px",
                  }}
                  onClick={(e) => e.stopPropagation()}
                  aria-label="Open developer documentation"
                >
                  DOCS ↗
                </Link>
                <span
                  className="cap"
                  style={{
                    color: "var(--mut)",
                    fontFamily: "var(--m)",
                    fontSize: "12px",
                    letterSpacing: "0.08em",
                  }}
                >
                  {archOpen ? "COLLAPSE [−]" : "EXPAND DETAILS [+]"}
                </span>
              </div>
            </div>

            {archOpen && (
              <div
                style={{
                  marginTop: "24px",
                  borderTop: "1px solid var(--line)",
                  paddingTop: "24px",
                }}
              >
                <p className="lead" style={{ marginBottom: "20px" }}>
                  Every machine has a key in its secure chip, an ERC-4337 account owned by its
                  operator, and an identity in MachineRegistry. All machine swaps go through
                  HephRouter into the pool guarded by HephHook.
                </p>
                <div className="g" id="ar">
                  {ARCH_PARTS.map((part, idx) => (
                    <article
                      key={idx}
                      className="card swarm-target"
                      data-swarm-card={`arch-${idx}`}
                      data-tilt
                    >
                      <div className="cap swarm-target" data-swarm-parent={`arch-${idx}`}>
                        {part.badge}
                      </div>
                      <b className="swarm-target" data-swarm-parent={`arch-${idx}`}>
                        {part.title}
                      </b>
                      <p className="swarm-target" data-swarm-parent={`arch-${idx}`}>
                        {part.desc}
                      </p>
                    </article>
                  ))}
                </div>

                {/* Developer Documentation Action Strip */}
                <div
                  className="card swarm-target"
                  data-swarm-card="arch-docs-strip"
                  style={{
                    marginTop: "24px",
                    padding: "20px 24px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    flexWrap: "wrap",
                    gap: "16px",
                    borderLeft: "3px solid var(--hot)",
                    background: "rgba(255, 90, 31, 0.03)",
                  }}
                >
                  <div style={{ maxWidth: "620px" }}>
                    <div
                      className="cap"
                      style={{
                        color: "var(--hot)",
                        marginBottom: "4px",
                        fontSize: "11px",
                        letterSpacing: "0.08em",
                      }}
                    >
                      SYS://SPECIFICATIONS · SMART CONTRACTS & SDK
                    </div>
                    <div
                      style={{
                        fontFamily: "var(--sans)",
                        fontSize: "15px",
                        color: "var(--ink)",
                        lineHeight: 1.5,
                      }}
                    >
                      Looking for smart contract ABIs, EIP-712 typed data schemas, or Forge SDK code
                      examples?
                    </div>
                  </div>
                  <Link
                    href="/docs"
                    className="btn ghost"
                    style={{
                      height: "42px",
                      minHeight: "42px",
                      padding: "0 20px",
                      fontSize: "13px",
                      whiteSpace: "nowrap",
                    }}
                  >
                    Open Developer Docs &rarr;
                  </Link>
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Roadmap Section */}
      <section id="roadmap" className="sec">
        <div className="wrap">
          <div style={{ marginBottom: "20px" }}>
            <h2 className="swarm-target">
              One real fleet
              <br />
              <span className="hot">first.</span>
            </h2>
          </div>
          <div className="road" id="rd">
            {ROADMAP.map((r, i) => (
              <div
                key={i}
                className={`swarm-target ${r.active ? "on" : ""}`}
                data-swarm-card={`road-${i}`}
              >
                <i />
                <div className="cap swarm-target" data-swarm-parent={`road-${i}`}>
                  {r.week}
                </div>
                <b
                  className="swarm-target"
                  data-swarm-parent={`road-${i}`}
                  style={{ font: "900 30px var(--d)", textTransform: "uppercase" }}
                >
                  {r.title}
                </b>
                <p
                  className="swarm-target"
                  data-swarm-parent={`road-${i}`}
                  style={{ color: "var(--mut)", margin: "4px 0 0" }}
                >
                  {r.desc}
                </p>
              </div>
            ))}
          </div>
          <p className="cap swarm-target" style={{ marginTop: "32px", maxWidth: "640px" }}>
            Honest market note: DePIN on Robinhood Chain is close to zero today. HEPH is a
            first-mover bet that starts with one niche and one pilot partner, then bridges fleets
            already running on other chains.
          </p>
        </div>
      </section>

      {/* CTA Section */}
      <section id="cta" className="cta grid">
        <div className="wrap">
          <div className="cap swarm-target" style={{ marginBottom: "20px" }}>
            PILOT PROGRAM
          </div>
          <h2 className="swarm-target" style={{ fontSize: "clamp(64px,12vw,180px)" }}>
            Light
            <br />
            <span className="hot">the forge.</span>
          </h2>
          <p className="lead swarm-target" style={{ margin: "24px auto 32px" }}>
            We&apos;re onboarding our first fleets of robots, drones, and chargers. Tight caps, a
            kill switch, and a team that ships with you.
          </p>
          <Link className="btn swarm-target" href="/pilot">
            Apply for pilot &rarr;
          </Link>
        </div>
      </section>
    </main>
  );
}
