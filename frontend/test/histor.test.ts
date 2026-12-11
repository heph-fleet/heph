import { describe, expect, it } from "bun:test";
import {
  describeReport,
  fetchHistorRecord,
  HISTOR_FACT_LABELS,
  HISTOR_SIGNING_LABEL,
  historProofUrl,
  interpretHistorResponse,
  type HistorAttestedReport,
} from "../src/lib/histor";

const report = (overrides: Partial<HistorAttestedReport>): HistorAttestedReport => ({
  seq: 1,
  recordedAt: 1,
  anchored: false,
  reportedAt: 1,
  report: null,
  erased: false,
  ...overrides,
});

describe("Histor UI client", () => {
  it("uses the required signing label verbatim", () => {
    expect(HISTOR_SIGNING_LABEL).toBe(
      "Software-signed today. Hardware-backed signing comes with Hallmark.",
    );
  });

  it("maps API responses to honest states", () => {
    const data = { records: { count: 1 }, enforced: {} };
    expect(interpretHistorResponse(200, { data })).toEqual({
      state: "ok",
      record: data as never,
    });
    expect(interpretHistorResponse(404, { error: { code: "NO_RECORD" } }).state).toBe("no_record");
    expect(interpretHistorResponse(404, { error: { code: "UNKNOWN_MACHINE" } }).state).toBe(
      "unknown_machine",
    );
  });

  it("never treats a broken or unexpected response as a record", () => {
    for (const [status, body] of [
      [200, null],
      [200, { data: {} }],
      [404, null],
      [429, null],
      [503, { error: { code: "HISTOR_UNAVAILABLE" } }],
    ] as const) {
      expect(interpretHistorResponse(status, body).state).toBe("unavailable");
    }
  });

  it("asks the same endpoint the API documents and survives network failures", async () => {
    let requested = "";
    const ok = (async (url: string) => {
      requested = url;
      return new Response("{}", { status: 503 });
    }) as unknown as typeof fetch;
    await fetchHistorRecord("https://api.example", "heph-ref-001", ok);
    expect(requested).toBe("https://api.example/v1/histor/heph-ref-001/check-before-hire");

    const down = (async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    expect((await fetchHistorRecord("https://api.example", "x", down)).state).toBe("unavailable");
  });

  it("builds proof links per record", () => {
    expect(historProofUrl("https://api.example", "0xab", 7)).toBe(
      "https://api.example/v1/memory/0xab/7/proof",
    );
  });

  it("describes reports without inventing values", () => {
    expect(describeReport(report({ report: { firmwareVersion: "1.2.0" } }))).toBe("Firmware 1.2.0");
    expect(describeReport(report({ report: { status: "ok", uptimeSeconds: 3600 } }))).toBe(
      "Status ok · uptime 3,600 s",
    );
    expect(describeReport(report({ erased: true }))).toBe("Payload erased");
    expect(describeReport(report({}))).toBe("Payload not available");
    expect(describeReport(report({ report: { other: 1 } }))).toBe("Unrecognized report");
  });

  it("shows no trust score among the figures", () => {
    expect(HISTOR_FACT_LABELS.flat().join(" ")).not.toMatch(/score|rating|trust/i);
  });
});
