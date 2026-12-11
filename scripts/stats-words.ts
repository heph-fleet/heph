/**
 * T10 of the stats brief: looks for forbidden words in what the page itself says. Only the
 * <main> part is read; the menu and the footer are shared by every page.
 *
 *   bun scripts/stats-words.ts [page-url]
 */
const URL_ARG = process.argv[2] ?? "http://localhost:3000/stats";

/** Prices, market figures, promises, and claims the brief rules out. */
const FORBIDDEN = [
  "price",
  "market cap",
  "marketcap",
  "fdv",
  "volume",
  "apy",
  "audited",
  "partner",
  "guaranteed",
  "trustless",
  "buy $heph",
  "to the moon",
];

async function main() {
  const res = await fetch(URL_ARG, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`${URL_ARG} answered ${res.status}`);
  const html = await res.text();
  const main = /<main[\s\S]*?<\/main>/i.exec(html)?.[0];
  if (!main) throw new Error("No <main> found in the page");
  const text = main
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&#x27;|&apos;/g, "'")
    .toLowerCase();
  const found = FORBIDDEN.filter((word) => text.includes(word));
  console.log(`${URL_ARG}: ${text.length} characters read`);
  console.log(found.length ? `FOUND: ${found.join(", ")}` : "No forbidden word found.");
  process.exitCode = found.length ? 1 : 0;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 2;
});
