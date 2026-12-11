import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { decodeAgentMetadata, parseWitnessKeyFromAgentUri } from "@heph/anamnesis";
import { buildAgentDataUri, buildReplacementAgentUri } from "../../scripts/agent-uri";

const root = `${import.meta.dir}/../..`;
const metadata = (n: number) =>
  JSON.parse(readFileSync(`${root}/frontend/public/agents/ref-00${n}.json`, "utf8"));

describe("Machine agent URI", () => {
  it("carries the reference metadata inside the URI", () => {
    for (const n of [1, 2, 3]) {
      const uri = buildAgentDataUri(metadata(n));
      expect(uri.startsWith("data:application/json;base64,")).toBe(true);
      expect(decodeAgentMetadata(uri)).toEqual(metadata(n));
    }
  });

  it("keeps a witness key that is already on-chain", () => {
    const witness = `0x${"5".repeat(40)}`;
    const current = buildAgentDataUri({ name: "old", heph: { witnessKey: witness } });
    const next = buildReplacementAgentUri(metadata(1), current);
    expect(parseWitnessKeyFromAgentUri(next)).toBe(witness as `0x${string}`);
    expect(decodeAgentMetadata(next)?.name).toBe("HEPH-REF-001");
  });

  it("replaces a web address with the plain metadata", () => {
    const next = buildReplacementAgentUri(metadata(2), "https://example.test/agent.json");
    expect(decodeAgentMetadata(next)).toEqual(metadata(2));
  });

  it("has no default domain in the registration script", () => {
    const script = readFileSync(`${root}/scripts/register-reference-machines.ts`, "utf8");
    expect(script).not.toContain("heph.xyz");
  });
});
