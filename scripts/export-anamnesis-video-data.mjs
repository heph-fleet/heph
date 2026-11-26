// scripts/export-anamnesis-video-data.mjs
// Exports authentic live data from HEPH backend production for video production.

import fs from "node:fs/promises";
import path from "node:path";

const BASE_URL = "https://heph-backend-production.up.railway.app";
const WEBSITE_URL = "https://hephfleet.tech";

async function fetchJson(endpoint) {
  try {
    const res = await fetch(`${BASE_URL}${endpoint}`, {
      headers: { "Cache-Control": "no-cache" },
    });
    if (!res.ok) {
      console.warn(`[WARN] ${endpoint} returned status ${res.status}`);
      return null;
    }
    return await res.json();
  } catch (err) {
    console.error(`[ERROR] Failed to fetch ${endpoint}:`, err.message);
    return null;
  }
}

async function main() {
  console.log("Fetching live data from", BASE_URL, "...");

  const [
    passportsList,
    ref001Detail,
    ref001Activity,
    ref001Chains,
    ref002Detail,
    ref002Activity,
    ref002Chains,
    stats,
  ] = await Promise.all([
    fetchJson("/v1/passports"),
    fetchJson("/v1/passports/heph-ref-001"),
    fetchJson("/v1/passports/heph-ref-001/activity?limit=100"),
    fetchJson("/v1/passports/heph-ref-001/chains"),
    fetchJson("/v1/passports/heph-ref-002"),
    fetchJson("/v1/passports/heph-ref-002/activity?limit=100"),
    fetchJson("/v1/passports/heph-ref-002/chains"),
    fetchJson("/api/stats"),
  ]);

  const outputData = {
    metadata: {
      exportedAt: new Date().toISOString(),
      backendUrl: BASE_URL,
      websiteUrl: WEBSITE_URL,
      network: {
        primary: {
          chainId: 4663,
          name: "Robinhood Chain Mainnet",
          rpcUrl: "https://rpc.mainnet.chain.robinhood.com",
          explorerUrl: "https://robinhoodchain.blockscout.com",
        },
        secondary: {
          chainId: 42161,
          name: "Arbitrum One",
          rpcUrl: "https://arb1.arbitrum.io/rpc",
          explorerUrl: "https://arbiscan.io",
        },
      },
      verifiedContracts: {
        robinhoodChainMainnet: {
          MachineRegistry: "0x45a173603b6b71b307ccf709bd0fb0723f715b31",
          HephAccountFactory: "0x4cbb7db97f20931cfcda5b501e156686a8106526",
          HephPaymaster: "0xa1739bc3cad77be357b687c6328801a884180973",
          SurplusSweeper: "0xe25166baa539ee45d16b31b687e9f98881b8f909",
          PoolManager: "0x326a62455701a78b80dd1735e6796f9ab1a0bad2",
          PassportBroadcaster: "0xeb4de8502ff34a150c966f9a9bbee5dee1e0cd29",
          SentinelGuardianModule: "0xcce3e5f1b86dfed753a7dd9f5d98214524ad4c14",
        },
        arbitrumOne: {
          PassportMirror: "0xbf1f9ea84820b619edc58ed15304eb22547fbc07",
        },
      },
    },

    videoProductionContext: {
      title: "HEPH v1.6 Anamnesis Teaser (30s)",
      briefDocument: "heph-anamnesis-video-brief.md",
      technicalSpecs: {
        durationSeconds: 30,
        aspectRatios: ["16:9 (1920x1080)", "9:16 (1080x1920)"],
        colorPalette: {
          charcoalBackground: "#050505",
          moltenOrange: "#FF5A1F",
          amberGold: "#E09B3D",
          inkLight: "#EDE8DF",
          borderLine: "#1E1C1A",
          glitchRed: "#FF3B30",
        },
        typography: {
          primaryFont: "Geist, sans-serif",
          displayFont: "Big Shoulders Display, sans-serif",
          monoFont: "Geist Mono, monospace",
        },
        brandingTagline: "Anamnesis: the memory layer for Physical AI.",
        officialCopy: "Every machine remembers. Nothing gets rewritten.",
        endCardText: "HEPH v1.6 · In development",
        rules: {
          allowedPhrases: [
            "the memory layer for Physical AI",
            "verifiable machine memory",
            "machine logbook",
            "tamper-evident",
            "every entry anchored on Robinhood Chain",
            "independently verifiable",
            "in development",
          ],
          forbiddenPhrases: [
            "trustless",
            "immutable forever",
            "AI memory",
            "the machine learns",
            "remembers like a brain",
            "compliant",
            "live now",
            "token airdrop / new coin",
          ],
        },
      },
      storyboardMapping: {
        second_00_to_03: {
          starSection: "S: Situation",
          voiceoverSubtitle: "Machines on HEPH already act and pay on their own.",
          onScreenBadge: "Reference device",
          subject: "HEPH-REF-001 (Autonomous Delivery Robot) & HEPH-REF-002 (EV Charger)",
        },
        second_03_to_08: {
          starSection: "S: Situation",
          voiceoverSubtitle: "Every payment. Every freeze.",
          recordedUrl: `${WEBSITE_URL}/passport/heph-ref-001`,
          sampleRealActivities: [
            {
              event: "payment_settled",
              detail: "0.80 USDG payment to HEPH-REF-002",
              txHash: "0x4610ff6092384b69f37b400c17778379bf89dc4d2c9d39b96870f766910f6202",
            },
            {
              event: "policy_updated",
              detail: "Daily Cap 40 USDG / Per-Tx Cap 5 USDG",
              txHash: "0x2d5e3a5f246881724dd794a2e3a7492b4dc8481001a2806f65ef3522b5a3c435",
            },
            {
              event: "frozen_by_sentinel",
              detail: "Machine Frozen by SentinelGuardianModule",
              actor: "0xcce3e5f1b86dfed753a7dd9f5d98214524ad4c14",
              txHash: "0xb8deaa09c74730f89a098cc1e2fb7add397ec18428908212c43612cba8443c41",
            },
            {
              event: "unfrozen_by_operator",
              detail: "Machine Unfrozen by Operator Safe",
              actor: "0x911bf0fd05a53ec2d06952ee2fca8b17cbea3bad",
              txHash: "0xa61d75d5fc9d94cffd5e76d87ac62689fb39b21ec013e3cd53660277d41e8186",
            },
          ],
        },
        second_08_to_10: {
          starSection: "T: Task",
          voiceoverSubtitle: "But who remembers what they did...",
          visualEffect: "Glitch & red jitter on target log line (highlighting tampering risk)",
        },
        second_10_to_13: {
          starSection: "T: Task",
          voiceoverSubtitle: "...and can that memory be trusted?",
          onScreenText: "Memory & Context Poisoning: OWASP Agentic Top 10 (ASI06)",
        },
        second_13_to_17: {
          starSection: "A: Action",
          voiceoverSubtitle: "Anamnesis chains every event, machine by machine...",
          requiredWatermark: "Concept animation",
          visualConcept: "Orange hexagonal blocks connecting via glowing laser hash chain",
        },
        second_17_to_20: {
          starSection: "A: Action",
          voiceoverSubtitle: "...and anchors it on Robinhood Chain.",
          requiredWatermark: "Concept animation",
          visualConcept:
            "Blocks condense into Merkle root, locking into iron anvil marked 'Robinhood Chain · 4663'",
          audioCue: "Heavy metallic anvil hammer hit at second 19",
        },
        second_20_to_23: {
          starSection: "A: Action",
          voiceoverSubtitle: "Events like this, chained and anchored.",
          liveTxShowcase: {
            description: "Actual mainnet Freeze transaction on Blockscout",
            txHash: "0xfb4341cb00a206e3cc25f3d60060d97115fedb362515ae65f211f3a1c15781e6",
            blockscoutUrl:
              "https://robinhoodchain.blockscout.com/tx/0xfb4341cb00a206e3cc25f3d60060d97115fedb362515ae65f211f3a1c15781e6",
            status: "Success",
            network: "Robinhood Chain Mainnet (4663)",
          },
        },
        second_23_to_27: {
          starSection: "R: Expected Result",
          voiceoverSubtitle: "Every machine remembers. Nothing gets rewritten.",
          brandingHeader: "ANAMNESIS",
          brandingSubheader: "The memory layer for Physical AI.",
          audioCue: "Second deep forge boom / anvil hit at second 23",
        },
        second_27_to_30: {
          starSection: "R: Expected Result",
          endCard: {
            title: "HEPH",
            versionStatus: "HEPH v1.6 · In development",
            canonicalUrl: "hephfleet.tech",
          },
        },
      },
    },

    liveMachines: {
      ref001: {
        summary: ref001Detail?.data ?? null,
        omnichain: ref001Chains?.data ?? null,
        activityCount: ref001Activity?.data?.length ?? 0,
        recentActivity: ref001Activity?.data ?? [],
      },
      ref002: {
        summary: ref002Detail?.data ?? null,
        omnichain: ref002Chains?.data ?? null,
        activityCount: ref002Activity?.data?.length ?? 0,
        recentActivity: ref002Activity?.data ?? [],
      },
      allCuratedPassports: passportsList?.data ?? [],
    },

    ecosystemStats: stats?.data ?? null,
  };

  const outputPath = path.resolve(process.cwd(), "anamnesis-video-data.json");
  await fs.writeFile(outputPath, JSON.stringify(outputData, null, 2), "utf8");
  console.log(`Successfully exported authentic data to: ${outputPath}`);
}

main().catch((err) => {
  console.error("Export script failed:", err);
  process.exit(1);
});
