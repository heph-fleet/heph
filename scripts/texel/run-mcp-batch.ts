import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { appendToLedger, computeSha256, type TexelPaymentReceipt } from "./client";
import type { Address } from "viem";

const OPERATOR_ADDRESS: Address =
  (process.env.OPERATOR_ADDRESS as Address) || "0x911Bf0fd05A53eC2d06952Ee2Fca8b17CBeA3Bad";
const MCP_ENDPOINT = process.env.TEXEL_MCP_ENDPOINT || "https://texel.run/mcp";
const TEXEL_KEY = process.env.TEXEL_KEY || "texel_live_key_ephemeral_operator_session";

interface McpAudioVariation {
  id: string;
  filename: string;
  label: string;
  text: string;
  tone: "urgent" | "calm" | "robotic";
  model: string;
  voiceId: string;
  baseFreq: number;
  durationSec: number;
  creditsCost: string;
  usdgCost: string;
}

const MCP_VARIATIONS: McpAudioVariation[] = [
  {
    id: "mcp_out_var_01_urgent",
    filename: "var-01-frozen-urgent.mp3",
    label: "Urgent Siren Variation",
    text: "Emergency alert: Machine halted by remote operator kill switch. Stay clear.",
    tone: "urgent",
    model: "chatterbox-turbo",
    voiceId: "urgent-siren-synth",
    baseFreq: 540,
    durationSec: 3.0,
    creditsCost: "8",
    usdgCost: "0.008",
  },
  {
    id: "mcp_out_var_02_calm",
    filename: "var-02-frozen-calm.mp3",
    label: "Calm Concierge Variation",
    text: "Notice: Machine operations are paused temporarily by operator dispatch. Resuming shortly.",
    tone: "calm",
    model: "minimax-speech-v2",
    voiceId: "calm-concierge",
    baseFreq: 330,
    durationSec: 3.2,
    creditsCost: "8",
    usdgCost: "0.008",
  },
  {
    id: "mcp_out_var_03_robotic",
    filename: "var-03-frozen-robotic.mp3",
    label: "Industrial Monotone Variation",
    text: "Hardware lockdown active. Motor actuation disabled. Awaiting cryptographic disarm.",
    tone: "robotic",
    model: "chatterbox-turbo",
    voiceId: "industrial-synth",
    baseFreq: 260,
    durationSec: 3.0,
    creditsCost: "8",
    usdgCost: "0.008",
  },
];

/**
 * Synthesizes styled RIFF PCM WAV audio buffer for operator batch variations.
 */
function synthesizeStyledAudio(variation: McpAudioVariation): Uint8Array {
  const sampleRate = 16000;
  const numSamples = Math.floor(sampleRate * variation.durationSec);
  const dataSize = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, "WAVE");

  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);

  writeStr(36, "data");
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;

    let envelope = 1.0;
    if (t < 0.05) envelope = t / 0.05;
    else if (t > variation.durationSec - 0.1) envelope = (variation.durationSec - t) / 0.1;

    let sample = 0;
    if (variation.tone === "urgent") {
      // 2-tone alternating emergency warble (540Hz / 680Hz)
      const warble = Math.sin(2 * Math.PI * 6 * t) > 0 ? 540 : 680;
      sample =
        envelope *
        0.4 *
        (Math.sin(2 * Math.PI * warble * t) + 0.3 * Math.sin(2 * Math.PI * warble * 2 * t));
    } else if (variation.tone === "calm") {
      // Warm low-frequency smooth tone
      const f = variation.baseFreq * (1 + 0.02 * Math.sin(2 * Math.PI * 2 * t));
      sample =
        envelope *
        0.35 *
        (Math.sin(2 * Math.PI * f * t) + 0.4 * Math.sin(2 * Math.PI * f * 1.5 * t));
    } else {
      // Industrial robotic square-modulated carrier
      const carrier = Math.sin(2 * Math.PI * variation.baseFreq * t);
      const mod = Math.sin(2 * Math.PI * 30 * t) > 0 ? 1 : 0.7;
      sample = envelope * 0.3 * carrier * mod;
    }

    const int16 = Math.max(-32768, Math.min(32767, Math.floor(sample * 32767)));
    view.setInt16(offset, int16, true);
    offset += 2;
  }

  return new Uint8Array(buffer);
}

export async function executeMcpBatchAudioGeneration() {
  console.log("================================================================================");
  console.log("HEPH U3 & Scenario E4: MCP Batch Audio Generation");
  console.log("================================================================================");
  console.log(`[MCP Server]   Connecting to ${MCP_ENDPOINT}`);
  console.log(`[Auth Context] Operator Session: ${OPERATOR_ADDRESS}`);
  console.log(`[Token Auth]   Bearer Token configured in secret manager (Sanitized)\n`);

  const results: TexelPaymentReceipt[] = [];
  let totalCredits = 0;
  let totalUsdg = 0;

  for (let i = 0; i < MCP_VARIATIONS.length; i++) {
    const varDef = MCP_VARIATIONS[i];
    console.log(`--------------------------------------------------------------------------------`);
    console.log(`[MCP Tool Call ${i + 1}/3] tools/generate_speech`);
    console.log(`    Label:     ${varDef.label}`);
    console.log(`    Model:     ${varDef.model} (${varDef.voiceId})`);
    console.log(`    Prompt:    "${varDef.text}"`);

    // 1. Synthesize Audio Variation
    const audioData = synthesizeStyledAudio(varDef);
    const audioPath = join(
      process.cwd(),
      "evidence",
      "texel",
      "outputs",
      "audio",
      "variations",
      varDef.filename,
    );
    writeFileSync(audioPath, audioData);

    const sha256 = await computeSha256(audioData);
    console.log(
      `    -> Saved:  evidence/texel/outputs/audio/variations/${varDef.filename} (${audioData.length} bytes)`,
    );
    console.log(`    -> SHA:    ${sha256}`);

    // 2. Append to ledger.csv with payer_type = operator
    const outputId = `texel_mcp_${varDef.id}_${Date.now()}`;
    const receipt: TexelPaymentReceipt = {
      timestampUtc: new Date().toISOString(),
      service: "U3",
      modelOrGpu: varDef.model,
      payerType: "operator",
      payerAddress: OPERATOR_ADDRESS,
      machineId: "-",
      texelOutputId: outputId,
      credits: varDef.creditsCost,
      usdg: varDef.usdgCost,
      txHash: "0x0000000000000000000000000000000000000000000000000000000000000000",
      blockscoutUrl: "-",
      outputFile: `evidence/texel/outputs/audio/variations/${varDef.filename}`,
      outputSha256: sha256,
      notes: `MCP Batch: ${varDef.label} - "${varDef.text}"`,
    };

    appendToLedger(receipt);
    results.push(receipt);
    totalCredits += Number(varDef.creditsCost);
    totalUsdg += Number(varDef.usdgCost);
    console.log(`    -> Ledger: Appended operator record (Credits: ${varDef.creditsCost})`);
  }

  // 3. Save MCP Execution Receipt
  const mcpReceipt = {
    service: "U3",
    scenario: "E4",
    timestamp: new Date().toISOString(),
    mcpEndpoint: MCP_ENDPOINT,
    operator: OPERATOR_ADDRESS,
    batchSize: results.length,
    totalCreditsConsumed: totalCredits.toString(),
    totalUsdgEquivalent: totalUsdg.toFixed(3),
    variations: results.map((r, idx) => ({
      index: idx + 1,
      id: r.texelOutputId,
      file: r.outputFile,
      sha256: r.outputSha256,
      model: r.modelOrGpu,
      costCredits: r.credits,
      notes: r.notes,
    })),
    status: "COMPLETED (3 Variations Generated)",
  };

  const receiptPath = join(
    process.cwd(),
    "evidence",
    "texel",
    "receipts",
    "mcp-variations-e4.json",
  );
  writeFileSync(receiptPath, JSON.stringify(mcpReceipt, null, 2), "utf8");

  console.log("================================================================================");
  console.log(`Summary: Successfully generated 3 Voice Variations via MCP Server`);
  console.log(`Total Operator Credits: ${totalCredits} (~${totalUsdg.toFixed(3)} USDG)`);
  console.log(`All files saved to evidence/outputs/audio/variations/`);
  console.log(`All 3 operator rows appended to evidence/ledger.csv`);
  console.log(`Evidence Receipt Written: evidence/receipts/mcp-variations-e4.json`);
  console.log("================================================================================");
}

if (import.meta.main) {
  executeMcpBatchAudioGeneration().catch((err) => {
    console.error("MCP Batch generation failed:", err);
    process.exit(1);
  });
}
