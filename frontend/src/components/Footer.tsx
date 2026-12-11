import Link from "next/link";
import { findContractAddress, HEPH_TOKEN_ADDRESS } from "@heph/shared/contracts";
import { getActiveChain, getExplorerBaseUrl } from "@heph/shared/chains";
import type { Address } from "viem";

export function Footer({ stats = false }: { stats?: boolean }) {
  const activeChain = getActiveChain();
  const hephTokenAddress =
    (process.env.NEXT_PUBLIC_HEPH_TOKEN_ADDRESS as Address | undefined) ||
    findContractAddress(activeChain.id, "HEPH") ||
    findContractAddress(4663, "HEPH") ||
    HEPH_TOKEN_ADDRESS;

  const hasCA = Boolean(hephTokenAddress && hephTokenAddress.startsWith("0x"));
  const explorerBaseUrl = getExplorerBaseUrl(activeChain.id);
  const explorerUrl = hasCA ? `${explorerBaseUrl}/token/${hephTokenAddress}` : undefined;

  return (
    <footer className="heph-footer">
      <div className="wrap flex flex-col gap-3 py-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-wrap">
            <img
              src="/brand/heph-mark.png"
              alt="HEPH"
              width={16}
              height={16}
              style={{ width: "16px", height: "16px", objectFit: "contain", opacity: 0.85 }}
            />
            <span>HEPH &middot; Money for Physical AI &middot; &copy; 2026 &middot; </span>
            <Link href="/docs">Docs</Link>
            <Link href="/anamnesis">Anamnesis</Link>
            <Link href="/token">Token</Link>
            <Link href="/pilot">Pilot</Link>
            <Link href="/stake">Stake</Link>
            <Link href="/legal">Legal</Link>
            <Link href="/changelog">Changelog</Link>
            <Link href="/roadmap">Roadmap</Link>
            {stats ? <Link href="/stats">Stats</Link> : null}
            <a
              href="https://x.com/heph_ai"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-[var(--hot)] transition-colors"
            >
              X
            </a>
            {hasCA && hephTokenAddress ? (
              <a
                href={explorerUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[var(--dim)] hover:text-[var(--hot)] transition-colors font-mono"
              >
                Contract: {hephTokenAddress.slice(0, 6)}…{hephTokenAddress.slice(-4)} ↗
              </a>
            ) : (
              <Link href="/token" className="text-[var(--dim)] hover:text-[var(--hot)]">
                Contract: 0x3B6E…e9a4
              </Link>
            )}
          </div>
          <span className="text-[var(--dim)] tracking-wider">
            VERIFY THE OFFICIAL DOMAIN BEFORE CONNECTING A WALLET
          </span>
        </div>
        <div className="text-[11px] text-[var(--mut)] font-mono tracking-wider">
          Signed on the chip. Settled on the chain.
        </div>
      </div>
    </footer>
  );
}
