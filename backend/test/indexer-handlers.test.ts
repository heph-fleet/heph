import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Anyone can send transactions that the indexer reads. A handler that fails on one of them
 * stops the whole indexer.
 */
describe("Indexer handlers", () => {
  const source = readFileSync(
    join(import.meta.dir, "..", "..", "indexer", "src", "index.ts"),
    "utf8",
  );

  it("never updates an operator row that an outside wallet may not have", () => {
    // setGuardian and fleet freezes are open to any wallet: updating a missing row stops Ponder.
    expect(source).not.toContain("db.update(operators");
  });

  it("strips the NUL character from text chosen by a sender", () => {
    expect(source).toContain("agentUri: storableText(event.args.agentUri)");
    expect(source).toContain('replaceAll("\\u0000", "")');
  });
});
