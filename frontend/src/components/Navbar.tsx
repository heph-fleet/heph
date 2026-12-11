"use client";

import { useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useWallet } from "@/providers/WalletContext";
import { useTheme, THEMES } from "@/providers/ThemeContext";
import { useScrollLock } from "@/lib/useScrollLock";
import { navEntries, isNavActive } from "@/lib/navigation";
import { NavIcon } from "./NavIcons";

function shorten(addr: string) {
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

export function Navbar({ bazaar = false, stats = false }: { bazaar?: boolean; stats?: boolean }) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const isHome = pathname === "/";
  const { isConnected, address, isAuthenticated, isDemo, isAuthenticating, toggleWallet } =
    useWallet();
  const { theme, setTheme } = useTheme();
  const [themeOpen, setThemeOpen] = useState(false);
  // The open dropdown. "pinned" means it was clicked, so leaving it with the mouse keeps it.
  const [menu, setMenu] = useState<{ id: string; pinned: boolean } | null>(null);
  const navRef = useRef<HTMLElement | null>(null);

  // Lock background scrolling while the theme picker modal or mobile drawer is open
  useScrollLock(themeOpen || mobileOpen);

  // Close the mobile drawer and any dropdown on route change
  useEffect(() => {
    setMobileOpen(false);
    setMenu(null);
  }, [pathname]);

  // A dropdown closes on Escape (focus returns to its button) and on a click elsewhere
  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const group = navRef.current?.querySelector(`[data-group="${menu.id}"]`);
      if (group?.contains(document.activeElement)) group.querySelector("button")?.focus();
      setMenu(null);
    };
    const onPointer = (e: PointerEvent) => {
      if (!navRef.current?.contains(e.target as Node)) setMenu(null);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onPointer);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onPointer);
    };
  }, [menu]);

  // Close theme modal or mobile drawer on ESC key
  useEffect(() => {
    if (!themeOpen && !mobileOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setThemeOpen(false);
        setMobileOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [themeOpen, mobileOpen]);

  function closeAll() {
    setMobileOpen(false);
    setMenu(null);
  }

  const swarm = isHome ? "swarm-target" : "";
  const swarmStage = isHome ? "header-item" : undefined;

  return (
    <>
      <header
        id="hd"
        className={`heph-header ${mobileOpen ? "open" : ""} ${isHome ? "swarm-target" : ""}`.trim()}
        data-swarm-stage={isHome ? "header-frame" : undefined}
      >
        <div className="wrap">
          {/* Brand / Logo */}
          <Link
            href="/"
            className={`logo ${isHome ? "swarm-target" : ""}`.trim()}
            data-swarm-stage={isHome ? "header-item" : undefined}
            aria-label="HEPH home"
            onClick={() => setMobileOpen(false)}
          >
            <div className="logo-badge">
              <img
                src="/brand/heph-mark.png"
                alt="HEPH Logo"
                width={24}
                height={24}
                className="logo-mark"
              />
            </div>
            <span>HEPH</span>
          </Link>

          {/* Navigation */}
          <nav
            id="nv"
            ref={navRef}
            className={`heph-nav ${mobileOpen ? "open" : ""}`}
            aria-label="Main navigation"
          >
            {navEntries(bazaar, stats).map((entry) => {
              if (entry.kind === "link") {
                const active = isNavActive(entry.href, pathname);
                return (
                  <Link
                    key={entry.href}
                    href={entry.href}
                    aria-current={active ? "page" : undefined}
                    className={`nav-top ${active ? "active" : ""} ${swarm}`.trim()}
                    data-swarm-stage={swarmStage}
                    onClick={closeAll}
                  >
                    <NavIcon name={entry.icon} />
                    {entry.label}
                  </Link>
                );
              }
              const open = menu?.id === entry.id;
              const here = entry.items.some((item) => isNavActive(item.href, pathname));
              return (
                <div
                  key={entry.id}
                  data-group={entry.id}
                  className={`nav-group ${open ? "open" : ""} ${here ? "here" : ""}`.trim()}
                  onPointerEnter={(e) => {
                    if (e.pointerType === "mouse" && !open) {
                      setMenu({ id: entry.id, pinned: false });
                    }
                  }}
                  onPointerLeave={(e) => {
                    if (e.pointerType === "mouse") {
                      setMenu((now) => (now?.id === entry.id && !now.pinned ? null : now));
                    }
                  }}
                  onBlur={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget)) {
                      setMenu((now) => (now?.id === entry.id ? null : now));
                    }
                  }}
                >
                  <button
                    type="button"
                    className={`nav-trigger ${swarm}`.trim()}
                    data-swarm-stage={swarmStage}
                    aria-expanded={open}
                    aria-controls={`nav-${entry.id}`}
                    onClick={() =>
                      setMenu(open && menu.pinned ? null : { id: entry.id, pinned: true })
                    }
                  >
                    {entry.label}
                  </button>
                  <span className="nav-heading">{entry.label}</span>
                  <div className="nav-menu" id={`nav-${entry.id}`}>
                    {entry.items.map((item) => {
                      const active = isNavActive(item.href, pathname);
                      return (
                        <Link
                          key={item.href}
                          href={item.href}
                          aria-current={active ? "page" : undefined}
                          className={`nav-item ${active ? "active" : ""}`.trim()}
                          onClick={closeAll}
                        >
                          <span className="nav-tile">
                            <NavIcon name={item.icon} />
                          </span>
                          <span>
                            <b>{item.label}</b>
                            <small>{item.hint}</small>
                          </span>
                        </Link>
                      );
                    })}
                  </div>
                </div>
              );
            })}

            {/* X (Twitter) Link */}
            <a
              href="https://x.com/heph_ai"
              target="_blank"
              rel="noopener noreferrer"
              className={`nav-top nav-link-x ${swarm}`.trim()}
              data-swarm-stage={isHome ? "header-item" : undefined}
              title="Follow HEPH on X (@heph_ai)"
              aria-label="Follow HEPH on X (@heph_ai)"
              onClick={() => setMobileOpen(false)}
            >
              <svg
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="currentColor"
                aria-hidden="true"
              >
                <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
              </svg>
              <span className="nav-x-text">Follow on X</span>
            </a>

            {/* Mobile-only CTA in drawer */}
            <div className="mobile-only-acts">
              <Link href="/pilot" className="btn apply w-full" onClick={() => setMobileOpen(false)}>
                Apply for pilot &rarr;
              </Link>
            </div>
          </nav>

          {/* Action Buttons */}
          <div className="acts">
            {/* Wallet Trigger */}
            <button
              type="button"
              className={`btn ${!isAuthenticated && isConnected && !isDemo ? "hot" : "ghost"} ${isHome ? "swarm-target" : ""}`.trim()}
              data-swarm-stage={isHome ? "header-item" : undefined}
              id="wal"
              onClick={toggleWallet}
              disabled={isAuthenticating}
              title={
                isConnected
                  ? isAuthenticated
                    ? "Operator Session Active · Click for Account Info / Disconnect"
                    : "Wallet Connected · Click to Sign-In (SIWE)"
                  : "Connect browser wallet via RainbowKit"
              }
            >
              {isAuthenticating
                ? "Signing..."
                : !isConnected
                  ? "Connect wallet"
                  : !isAuthenticated && !isDemo
                    ? `${shorten(address!)} · Sign In`
                    : `${shorten(address!)}`}
            </button>

            {/* Desktop Pilot CTA */}
            <Link
              href="/pilot"
              className={`btn apply ${isHome ? "swarm-target" : ""}`.trim()}
              data-swarm-stage={isHome ? "header-item" : undefined}
              onClick={() => setMobileOpen(false)}
            >
              Apply for pilot
            </Link>

            {/* Theme Picker Modal Trigger */}
            <button
              type="button"
              className="btn-icon theme-toggle"
              onClick={() => setThemeOpen(true)}
              aria-label={`Current theme. Open theme picker.`}
              title="Select visual theme"
              aria-haspopup="dialog"
            >
              <span aria-hidden="true" style={{ display: "inline-flex", gap: "2px" }}>
                {["var(--ink)", "var(--mut)", "var(--hot)"].map((c, i) => (
                  <i
                    key={i}
                    style={{
                      width: "8px",
                      height: "8px",
                      borderRadius: "50%",
                      background: c,
                      border: "1px solid currentColor",
                    }}
                  />
                ))}
              </span>
            </button>

            {/* Theme Picker Modal (portal to <body> to stay viewport-centered) */}
            {themeOpen &&
              createPortal(
                <div className="theme-modal-backdrop" onClick={() => setThemeOpen(false)}>
                  <div
                    className="theme-modal"
                    role="dialog"
                    aria-modal="true"
                    aria-label="Select visual theme"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="theme-modal-head">
                      <span className="cap">SELECT VISUAL THEME</span>
                      <button
                        type="button"
                        className="btn-icon theme-modal-close"
                        onClick={() => setThemeOpen(false)}
                        aria-label="Close theme picker"
                      >
                        ✕
                      </button>
                    </div>
                    {(["LIGHT", "DARK"] as const).map((group) => {
                      const items = THEMES.filter((t) => (group === "DARK" ? t.dark : !t.dark));
                      if (items.length === 0) return null;
                      return (
                        <div key={group}>
                          <div className="theme-modal-group" aria-hidden="true">
                            {group} · {items.length}
                          </div>
                          <div className="theme-modal-grid">
                            {items.map((t) => (
                              <button
                                key={t.value}
                                type="button"
                                role="radio"
                                aria-checked={theme === t.value}
                                className="theme-modal-card"
                                onClick={() => {
                                  setTheme(t.value);
                                  setThemeOpen(false);
                                }}
                              >
                                <span className="theme-modal-dots" aria-hidden="true">
                                  {t.dots.map((d, i) => (
                                    <i key={i} style={{ background: d }} />
                                  ))}
                                </span>
                                <span className="theme-modal-text">
                                  {t.label}
                                  <small>{t.lore}</small>
                                </span>
                                {theme === t.value && (
                                  <span className="theme-modal-check" aria-hidden="true">
                                    ✓
                                  </span>
                                )}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>,
                document.body,
              )}

            {/* Mobile Hamburger Toggle */}
            <button
              className="burger"
              id="bg"
              type="button"
              aria-label="Toggle navigation menu"
              aria-expanded={mobileOpen}
              aria-controls="nv"
              onClick={() => setMobileOpen(!mobileOpen)}
            >
              {mobileOpen ? "✕" : "≡"}
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Drawer Backdrop for outside-click dismissal */}
      {mobileOpen && (
        <div
          className="nav-drawer-backdrop"
          aria-hidden="true"
          onClick={() => setMobileOpen(false)}
        />
      )}
    </>
  );
}
