"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { getActiveChain, getExplorerBaseUrl } from "@heph/shared/chains";
import { API_BASE_URL } from "@/lib/api";
import {
  SENTINEL_LABELS,
  SIM_EVENT_TYPES,
  SimRequestError,
  TX_LABELS,
  addActivity,
  addCard,
  capUsedPercent,
  createSimSession,
  describeSimError,
  eventTxKind,
  fetchSimState,
  formatAgo,
  formatCountdown,
  formatSimUsdg,
  sendSimAction,
  shareText,
  shareUrl,
  shortHash,
  simLink,
  type SimActionName,
  type SimActivity,
  type SimCard,
  type SimEvent,
  type SimState,
} from "@/lib/sim-client";
import type { ZoneId } from "@/lib/sim-world";
import { createControls } from "./scene";
import { SimIcon, SimTitleIcon, XLogo, type SimIconName, type SimTitleIconName } from "./SimIcons";
import { SimMemory, useSimMemory } from "./SimMemory";
import { SimStage } from "./SimStage";
import { Turnstile } from "./Turnstile";

const SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "";
/** A backend on this computer accepts a fixed captcha token; a public one never does. */
const LOCAL_API = /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(API_BASE_URL);
const PASSPORT = "/passport/heph-sim-001";
const LABEL = "Simulation machine · Virtual robot · real transactions · demo budget capped";
const OWN_HIJACK_MS = 5 * 60_000;

const STEPS: { icon: SimTitleIconName; title: string; text: string }[] = [
  {
    icon: "act",
    title: "You act",
    text: "Charge, freeze and release are real transactions from the robot's account on Robinhood Chain, each with its own link.",
  },
  {
    icon: "enforce",
    title: "HEPH enforces",
    text: "HEPH's payment service signs them and enforces the demo limits, and your browser never holds a key.",
  },
  {
    icon: "protect",
    title: "The robot is protected",
    text: "Payments that come too fast make a watchdog freeze it until the operator releases it, and the SIM Charger returns the money once a day.",
  },
];

type Notice = { tone: "ok" | "bad" | "info"; text: string };

const ZONE_HINTS: Record<ZoneId, string> = {
  package: "At the package shelf.",
  charger: "At the charging station. Press Charge to pay.",
  door: "At the door.",
};

export function SimView() {
  const explorer = getExplorerBaseUrl(Number(process.env.NEXT_PUBLIC_CHAIN_ID ?? 4663));
  const txUrl = (hash: string) => `${explorer}/tx/${hash}`;
  const controls = useRef(createControls());
  const ownHijackAt = useRef(0);
  const flashes = useRef(0);

  const state = useQuery({
    queryKey: ["simState"],
    queryFn: () => fetchSimState(API_BASE_URL),
    refetchInterval: 4_000,
    retry: false,
  });
  const data: SimState | undefined = state.data;
  const closed = state.error instanceof SimRequestError && state.error.code === "CLOSED";
  const online = Boolean(data) && !state.isError;
  const refetch = state.refetch;

  const [session, setSession] = useState<{ token: string; expiresAt: number } | null>(null);
  const [starting, setStarting] = useState(false);
  const [busy, setBusy] = useState<SimActionName | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [cards, setCards] = useState<SimCard[]>([]);
  const [activity, setActivity] = useState<SimActivity[]>([]);
  const [zone, setZone] = useState<ZoneId | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const strip = useRef<HTMLDivElement | null>(null);
  // The label must stay in sight: a small chip takes over once the strip is scrolled away.
  const [stripGone, setStripGone] = useState(false);

  useEffect(() => {
    const element = strip.current;
    if (!element || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      ([entry]) => setStripGone(!entry.isIntersecting),
      // The site header covers the top of the screen.
      { rootMargin: "-64px 0px 0px 0px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const frozen = data?.frozen ?? false;
  const pausedOnly = frozen && data?.frozenOnchain === false;
  const hijacked = !frozen && (data?.hijackRunning ?? false);

  useEffect(() => {
    controls.current.mood = frozen ? "frozen" : hijacked ? "hijacked" : "ready";
  }, [frozen, hijacked]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);

  /** Shows a message over the scene and adds it to the live activity. */
  const say = useCallback((tone: Notice["tone"], text: string, txHash?: string) => {
    setNotice({ tone, text });
    setActivity((list) => addActivity(list, { tone, text, txHash, at: Date.now() }));
  }, []);

  const flash = useCallback((kind: "paid" | "blocked") => {
    controls.current.flash = { kind, id: ++flashes.current };
  }, []);

  // The live feed: transactions and Sentinel events, also from other visitors.
  useEffect(() => {
    if (!online || typeof EventSource === "undefined") return;
    const source = new EventSource(`${API_BASE_URL}/v1/sim/events`);
    const onEvent = (message: MessageEvent<string>) => {
      let event: SimEvent;
      try {
        event = JSON.parse(message.data) as SimEvent;
      } catch {
        return;
      }
      const bad = event.type === "blocked" || event.type === "error" || event.type === "sentinel";
      say(bad ? "bad" : "info", event.message, event.txHash);
      if (bad) flash("blocked");
      if (event.type === "tx") flash("paid");
      const kind = eventTxKind(event);
      if (kind && event.txHash) {
        const own = kind === "sentinel_freeze" && Date.now() - ownHijackAt.current < OWN_HIJACK_MS;
        setCards((list) => addCard(list, { txHash: event.txHash!, kind, own, at: event.at }));
      }
      void refetch();
    };
    for (const type of SIM_EVENT_TYPES) {
      // "error" is also the connection error of EventSource, which carries no data.
      source.addEventListener(type, (message) => {
        if ((message as MessageEvent).data) onEvent(message as MessageEvent<string>);
      });
    }
    return () => source.close();
  }, [online, refetch, flash, say]);

  async function openSession(captchaToken: string) {
    try {
      setSession(await createSimSession(API_BASE_URL, captchaToken));
      say("ok", "Ready. The actions are live.");
    } catch (error) {
      say("bad", describeSimError(error));
    } finally {
      setStarting(false);
    }
  }

  function start() {
    if (SITE_KEY) return setStarting(true);
    if (LOCAL_API) return void openSession("local-captcha");
    say("bad", "The captcha is not set up on this site yet.");
  }

  const sessionLive = session !== null && session.expiresAt > now;

  /** On a narrow screen the buttons below the scene would leave the robot out of sight. */
  function showScene() {
    if (!window.matchMedia("(max-width: 860px)").matches) return;
    const stage = document.querySelector(".sim-stage");
    if (stage && stage.getBoundingClientRect().top < 0) {
      stage.scrollIntoView({ block: "start", behavior: "smooth" });
    }
  }

  async function act(action: SimActionName) {
    if (!sessionLive || !session) return start();
    setBusy(action);
    showScene();
    if (action === "charge") controls.current.route = ["charger"];
    if (action === "hijack") ownHijackAt.current = Date.now();
    try {
      const result = await sendSimAction(API_BASE_URL, session.token, action);
      say(result.blocked ? "bad" : "ok", result.message, result.txHash);
      if (result.blocked) flash("blocked");
      if (result.txHash) {
        // A charge can be the attempt that makes Sentinel act.
        const stopped = result.message.startsWith("Hijack stopped");
        const kind = action === "freeze" ? "freeze" : stopped ? "sentinel_freeze" : "payment";
        setCards((list) =>
          addCard(list, { txHash: result.txHash!, kind, own: !stopped, at: Date.now() }),
        );
      }
    } catch (error) {
      if (action === "hijack") ownHijackAt.current = 0;
      if (error instanceof SimRequestError && error.code === "SESSION_REQUIRED") setSession(null);
      say("bad", describeSimError(error));
      flash("blocked");
    } finally {
      setBusy(null);
      void refetch();
    }
  }

  function deliver() {
    showScene();
    controls.current.carrying = false;
    controls.current.route = ["package", "door"];
    say("info", "Delivering. No transaction: this is only movement.");
  }

  const onArrive = useCallback(
    (arrived: ZoneId) => {
      if (arrived === "package") controls.current.carrying = true;
      if (arrived === "door" && controls.current.carrying) {
        controls.current.carrying = false;
        say("ok", "Delivery done. Robot needs power.");
      }
    },
    [say],
  );

  const countdown =
    frozen && data?.unfreezeAt
      ? data.unfreezeAt > now
        ? `The operator releases it in ${formatCountdown(data.unfreezeAt - now)}.`
        : "The operator is releasing it…"
      : null;

  const disabled = !online || busy !== null;
  const action = (
    name: SimActionName | "deliver",
    icon: SimIconName,
    label: string,
    hint: string,
    {
      className = "",
      off = false,
      onClick = () => void act(name as SimActionName),
    }: { className?: string; off?: boolean; onClick?: () => void } = {},
  ) => (
    <button
      type="button"
      className={`sim-action ${className}`}
      // Delivering is only movement, so it also works while the simulator is closed.
      disabled={off || (name !== "deliver" && disabled)}
      onClick={onClick}
    >
      <SimIcon name={icon} />
      <span className="sim-action-text">
        <b>{busy === name ? "Sending…" : label}</b>
        <span>{hint}</span>
      </span>
    </button>
  );

  const [latest] = cards;
  const memory = useSimMemory(data?.machineId);
  const capUsed = capUsedPercent(data?.spentTodayUsdg, data?.dailyCapUsdg);
  const share = (card: SimCard) => shareUrl(shareText(card, txUrl(card.txHash)));
  const status = pausedOnly ? "Paused" : frozen ? "Frozen" : "Active";
  const link = simLink(online, state.isPending, closed);
  const chain = getActiveChain(Number(process.env.NEXT_PUBLIC_CHAIN_ID ?? 4663));

  return (
    <main className="wrap sim-page">
      <div className="terminal-status-strip sim-strip" ref={strip}>
        <div className="terminal-status-left">
          <span className={`terminal-led ${link.light}`} aria-hidden="true" />
          <span className="sim-strip-name">Simulation machine</span>
          <span className="terminal-divider">/</span>
          <span className="hot">
            {chain.name.toUpperCase()} {chain.id}
          </span>
          <span className="terminal-divider">/</span>
          <span>Virtual robot</span>
        </div>
        <div className="terminal-status-right">
          <span>
            Real transactions · <b className="hot">Demo budget capped</b>
          </span>
          <span className="terminal-divider">/</span>
          <span>
            Status: <b className="hot">{link.label}</b>
          </span>
        </div>
      </div>

      {starting && SITE_KEY && <Turnstile siteKey={SITE_KEY} onToken={openSession} />}

      {!online && (
        <p className="sim-banner mono" role="status">
          {state.isPending
            ? "Connecting to the simulator…"
            : closed
              ? "The simulator is not open yet. You can still drive the robot."
              : describeSimError(state.error)}
        </p>
      )}

      <div className="sim-head">
        <div>
          <span className="cap">Onchain robot simulator</span>
          <h1>
            Virtual robot. <span className="hot">Real transactions.</span>
          </h1>
          <p className="lead">
            Drive it, make it pay, try to break it. No wallet and no install needed.
          </p>
        </div>
        {online && !sessionLive && !starting && (
          <button type="button" className="btn sim-start" onClick={start}>
            Start
          </button>
        )}
      </div>

      <div className="sim-grid">
        <div className="sim-control">
          <section className="sim-panel">
            <span className="map-corner-marker tl" aria-hidden="true" />
            <span className="map-corner-marker tr" aria-hidden="true" />
            <div className="passport-mod-header">
              <div className="sim-title">
                <SimTitleIcon name="control" />
                <h2 className="passport-mod-tag sim-h">Robot Control</h2>
              </div>
            </div>
            <div className="sim-actions sim-primary">
              <p className={`mono sim-chiplabel ${stripGone ? "sim-chiplabel-on" : ""}`}>{LABEL}</p>
              {action(
                "charge",
                "bolt",
                `Charge · ${formatSimUsdg(data?.paymentUsdg ?? "10000")}`,
                "Pay the SIM Charger from the robot account",
                { className: "sim-charge", off: frozen },
              )}
              {action("hijack", "repeat", "Hijack the robot", "A burst of payments for Sentinel", {
                className: "sim-hijack",
                off: frozen || hijacked,
              })}
              {action("freeze", "pause", "Freeze", "Pull the brake. Anyone can.", {
                className: "sim-brake",
                off: frozen,
              })}
            </div>
            <div className="sim-actions sim-more">
              {action("pay-frozen", "blocked", "Try to pay while frozen", "It must be refused", {
                className: frozen ? "sim-next" : "",
                off: !frozen,
              })}
              {action("exceed-cap", "shield", "Exceed the cap", "Ask for more than the limit")}
              {action("deliver", "box", "Deliver package", "Movement only, no transaction", {
                off: frozen || hijacked,
                onClick: deliver,
              })}
            </div>

            <div className={`sim-release ${frozen ? "sim-release-on" : ""}`}>
              <SimIcon name="play" />
              <span className="sim-action-text">
                <b>Operator release</b>
                <span>
                  {countdown ?? "Automatic, after a freeze. Visitors cannot release the robot."}
                </span>
              </span>
            </div>

            <nav className="sim-links" aria-label="Robot links">
              <Link href={PASSPORT}>
                <SimIcon name="id" />
                Open Passport
              </Link>
              <Link href="/anamnesis">
                <SimIcon name="layers" />
                Open Memory
              </Link>
              {latest ? (
                <a href={share(latest)} target="_blank" rel="noreferrer">
                  <XLogo size={18} />
                  Share to X
                </a>
              ) : (
                <span aria-disabled="true">
                  <XLogo size={18} />
                  Share to X
                </span>
              )}
            </nav>
          </section>
        </div>

        <div className="sim-center">
          <SimStage
            controls={controls}
            onArrive={onArrive}
            onZone={setZone}
            frozen={frozen}
            card={
              data && (
                <>
                  <p>
                    <b>HEPH-SIM-001</b>
                    <span className={`badge ${frozen ? "bad" : "ok"}`}>{status}</span>
                  </p>
                  <dl className="mono">
                    <dt>Balance</dt>
                    <dd>{formatSimUsdg(data.balanceUsdg)}</dd>
                    <dt>Daily cap</dt>
                    <dd>{formatSimUsdg(data.dailyCapUsdg)}</dd>
                    <dt>Today spent</dt>
                    <dd>
                      {formatSimUsdg(data.spentTodayUsdg)} ({Math.round(capUsed)}%)
                    </dd>
                  </dl>
                </>
              )
            }
            dock={
              <div className="sim-actions">
                {online && !sessionLive && !starting && (
                  <button type="button" className="btn sim-start" onClick={start}>
                    Start
                  </button>
                )}
                {frozen ? (
                  action("pay-frozen", "blocked", "Try to pay while frozen", "It must be refused", {
                    className: "sim-charge",
                  })
                ) : (
                  <>
                    {action(
                      "charge",
                      "bolt",
                      `Charge · ${formatSimUsdg(data?.paymentUsdg ?? "10000")}`,
                      "Pay the SIM Charger",
                      { className: "sim-charge" },
                    )}
                    {action("hijack", "repeat", "Hijack the robot", "A burst of payments", {
                      className: "sim-hijack",
                      off: hijacked,
                    })}
                    {action("freeze", "pause", "Freeze", "Pull the brake", {
                      className: "sim-brake",
                    })}
                  </>
                )}
              </div>
            }
          >
            {data && !frozen && (
              <p className={`sim-chip mono ${hijacked ? "sim-chip-alarm" : ""}`}>
                {hijacked ? "Hijack in progress" : "Active"}
              </p>
            )}
            {frozen && (
              <p className="sim-frozen mono">
                <strong>{pausedOnly ? "PAUSED, not frozen onchain." : "FROZEN."}</strong>{" "}
                <span>{countdown ?? "Waiting for the operator."} Visitors cannot release it.</span>
              </p>
            )}
            {data?.capReached && (
              <p className="sim-frozen mono">Cap reached. The robot can&apos;t spend more today.</p>
            )}
            <div
              // A new message starts the fade again.
              key={notice?.text ?? "hint"}
              className={`sim-notice mono ${notice ? `sim-${notice.tone}` : ""}`}
              role="status"
              aria-live="polite"
            >
              {notice?.text ??
                (zone ? ZONE_HINTS[zone] : "Drive with the arrows, or pick an action.")}
            </div>
            {latest && (
              <ul className="sim-cards sim-latest">
                <li>
                  <span className="sim-card-name">
                    <b>{TX_LABELS[latest.kind]}</b>
                    <span className="mono">
                      {new Date(latest.at).toISOString().slice(11, 19)} UTC
                    </span>
                  </span>
                  <a
                    href={txUrl(latest.txHash)}
                    target="_blank"
                    rel="noreferrer"
                    className="mono sim-hash"
                  >
                    {latest.txHash.slice(0, 10)}… ↗
                  </a>
                  <a
                    href={share(latest)}
                    target="_blank"
                    rel="noreferrer"
                    className="btn ghost sim-small-btn"
                    aria-label="Share on X"
                  >
                    Share on
                    <XLogo />
                  </a>
                </li>
              </ul>
            )}
          </SimStage>

          <section className="sim-box sim-log">
            <span className="map-corner-marker tl" aria-hidden="true" />
            <span className="map-corner-marker tr" aria-hidden="true" />
            <div className="passport-mod-header sim-box-head">
              <div className="sim-title">
                <SimTitleIcon name="log" />
                <h2 className="passport-mod-tag sim-h">Transaction Log</h2>
              </div>
              <span className="sim-muted sim-small">Real transactions on Robinhood Chain</span>
              {data && (
                <a
                  className="sim-small"
                  href={`${explorer}/address/${data.account}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  View on Blockscout ↗
                </a>
              )}
            </div>
            {!data?.recent.length ? (
              <p className="sim-muted">{data ? "No transaction yet." : "-"}</p>
            ) : (
              <div className="sim-table">
                <table className="mono">
                  <thead>
                    <tr>
                      <th scope="col">Action</th>
                      <th scope="col">Amount</th>
                      <th scope="col">Time (UTC)</th>
                      <th scope="col">Transaction</th>
                      <th scope="col">Share</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.recent.map((tx) => (
                      <tr
                        key={tx.id}
                        className={tx.kind === "sentinel_freeze" ? "sim-row-alarm" : ""}
                      >
                        <td>
                          {TX_LABELS[tx.kind]}
                          {tx.status !== "confirmed" ? ` · ${tx.status}` : ""}
                        </td>
                        <td>{tx.amountUsdg !== "0" ? formatSimUsdg(tx.amountUsdg) : "-"}</td>
                        <td>{tx.createdAt.slice(11, 19)}</td>
                        <td>
                          {tx.txHash ? (
                            <a href={txUrl(tx.txHash)} target="_blank" rel="noreferrer">
                              {shortHash(tx.txHash)} ↗
                            </a>
                          ) : (
                            "-"
                          )}
                        </td>
                        <td>
                          {tx.txHash && tx.status === "confirmed" ? (
                            <a
                              aria-label={`Share this ${TX_LABELS[tx.kind]} on X`}
                              href={share({
                                txHash: tx.txHash,
                                kind: tx.kind,
                                own: cards.some((c) => c.txHash === tx.txHash && c.own),
                                at: Date.parse(tx.createdAt),
                              })}
                              target="_blank"
                              rel="noreferrer"
                            >
                              <XLogo /> ↗
                            </a>
                          ) : (
                            "-"
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>

        <aside className="sim-side">
          <section className="sim-box sim-status">
            <span className="map-corner-marker tl" aria-hidden="true" />
            <span className="map-corner-marker tr" aria-hidden="true" />
            <div className="passport-mod-header sim-box-head">
              <div className="sim-title">
                <SimTitleIcon name="status" />
                <h2 className="passport-mod-tag sim-h">Robot Status</h2>
              </div>
              {data && <span className={`badge ${frozen ? "bad" : "ok"}`}>{status}</span>}
            </div>
            <p>
              <b>HEPH-SIM-001</b> <span className="badge warn">Simulation machine</span>
            </p>
            <dl className="sim-facts mono">
              <dt>Passport ID</dt>
              <dd>{data ? <Link href={PASSPORT}>{shortHash(data.machineId)}</Link> : "-"}</dd>
              <dt>Memory (Anamnesis)</dt>
              <dd>{memory.data ? `${memory.data.summary.totalRecords} records` : "-"}</dd>
              <dt>Sentinel</dt>
              <dd>{data?.sentinel ? SENTINEL_LABELS[data.sentinel] : "-"}</dd>
              <dt>Balance</dt>
              <dd>{formatSimUsdg(data?.balanceUsdg)}</dd>
              <dt>Daily cap</dt>
              <dd>{formatSimUsdg(data?.dailyCapUsdg)}</dd>
              <dt>Spent today</dt>
              <dd>
                {formatSimUsdg(data?.spentTodayUsdg)}
                {data ? ` (${Math.round(capUsed)}%)` : ""}
              </dd>
              <dt>Left today</dt>
              <dd>{formatSimUsdg(data?.remainingTodayUsdg)}</dd>
              <dt>Per payment</dt>
              <dd>max {formatSimUsdg(data?.perTxCapUsdg)}</dd>
            </dl>
            <div
              className="sim-cap"
              role="progressbar"
              aria-label="Share of today's cap used"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(capUsed)}
            >
              <span style={{ width: `${capUsed}%` }} />
            </div>
            {data && (
              <p className="sim-small">
                <a href={`${explorer}/address/${data.account}`} target="_blank" rel="noreferrer">
                  Robot account ↗
                </a>
                <a href={`${explorer}/address/${data.charger}`} target="_blank" rel="noreferrer">
                  SIM Charger ↗
                </a>
              </p>
            )}
          </section>

          <section className="sim-box">
            <div className="passport-mod-header sim-box-head">
              <div className="sim-title">
                <SimTitleIcon name="activity" />
                <h2 className="passport-mod-tag sim-h">Live Activity</h2>
              </div>
              <span className="sim-muted sim-small">This visit</span>
            </div>
            {!activity.length ? (
              <p className="sim-muted">Nothing yet.</p>
            ) : (
              <ol className="sim-feed mono">
                {activity.map((item, index) => (
                  <li key={`${item.at}-${index}`} className={`sim-feed-${item.tone}`}>
                    <span>{item.text}</span>
                    <span className="sim-feed-meta">
                      {formatAgo(now - item.at)}
                      {item.txHash ? (
                        <a href={txUrl(item.txHash)} target="_blank" rel="noreferrer">
                          tx ↗
                        </a>
                      ) : (
                        <span>no tx</span>
                      )}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </section>

          {data && <SimMemory machineId={data.machineId} passport={PASSPORT} />}
        </aside>
      </div>

      <section className="sim-how">
        <div className="passport-mod-header">
          <div className="sim-title">
            <SimTitleIcon name="how" />
            <h2 className="passport-mod-tag sim-h">How it works</h2>
          </div>
        </div>
        <ol className="sim-steps">
          {STEPS.map((step) => (
            <li key={step.title} className="sim-box">
              <span className="sim-step-icon">
                <SimTitleIcon name={step.icon} size={28} />
              </span>
              <span className="passport-mod-tag">{step.title}</span>
              <p>{step.text}</p>
            </li>
          ))}
        </ol>
        <nav className="sim-more-links" aria-label="Read more">
          <Link className="btn ghost sim-small-btn" href="/docs">
            Docs →
          </Link>
          <Link className="btn ghost sim-small-btn" href="/anamnesis">
            Anamnesis →
          </Link>
          <Link className="btn ghost sim-small-btn" href="/partners">
            Have a real robot? The testing partner program opens later →
          </Link>
        </nav>
      </section>
    </main>
  );
}
