import { buildRssFeed } from "@/lib/changelog";

// Generated at build time from the same config as /changelog and /roadmap.
export const dynamic = "force-static";

export function GET() {
  return new Response(buildRssFeed(), {
    headers: { "Content-Type": "application/rss+xml; charset=utf-8" },
  });
}
