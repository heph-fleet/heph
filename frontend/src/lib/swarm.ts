/** Rules for the landing page "swarm build" intro. */

/** If the cursors have not built the first screen by then, it is shown anyway. */
export const SWARM_HERO_FALLBACK_MS = 7_000;
/** If the animation never starts at all (script failure), the page is shown anyway. */
export const SWARM_BOOT_FALLBACK_MS = 10_000;

const AUTOMATED_AGENT =
  /bot\b|bot\/|crawl|spider|slurp|headless|lighthouse|facebookexternalhit|preview/i;

/** Crawlers, screenshot tools and automated browsers get the finished page at once. */
export function isAutomatedClient(userAgent: string, webdriver: boolean | undefined): boolean {
  return webdriver === true || AUTOMATED_AGENT.test(userAgent);
}

/** Inline head script: works even when the application bundle fails to load. */
export const SWARM_BOOT_SCRIPT = `setTimeout(function(){var d=document.documentElement;if(location.pathname==="/"&&!d.dataset.swarmReady)d.classList.add("swarm-off")},${SWARM_BOOT_FALLBACK_MS});`;
