import { describe, expect, it } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { PONDER_SCHEMA, PONDER_SQL } from "../src/db/connection";

const SRC_DIR = join(import.meta.dir, "..", "src");
const INDEXER_TABLES =
  "machines|swaps|operators|protocol_fees|burns|policy_violations|daily_machine_spend|machine_events|sweeps";

function listSourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return listSourceFiles(full);
    return full.endsWith(".ts") ? [full] : [];
  });
}

describe("Indexer schema is configurable (Railway uses PONDER_SCHEMA=public)", () => {
  it("builds a quoted identifier from PONDER_SCHEMA", () => {
    expect(PONDER_SQL).toBe(`"${PONDER_SCHEMA}"`);
    expect(PONDER_SCHEMA).toMatch(/^[a-z_][a-z0-9_]*$/);
  });

  it("does not hardcode the `ponder.` schema prefix in backend SQL", () => {
    const pattern = new RegExp(`\\bponder\\.(${INDEXER_TABLES})\\b`);
    const offenders: string[] = [];

    for (const file of listSourceFiles(SRC_DIR)) {
      readFileSync(file, "utf8")
        .split(/\r?\n/)
        .forEach((line, index) => {
          if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
          if (pattern.test(line)) offenders.push(`${file}:${index + 1}`);
        });
    }

    expect(offenders).toEqual([]);
  });
});
