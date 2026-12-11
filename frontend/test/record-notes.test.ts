import { describe, expect, it } from "bun:test";
import { recordNote, RECORD_NOTES } from "@heph/shared/record-notes";

describe("record notes", () => {
  it("annotates the three records by hash, in any letter case", () => {
    const hashes = Object.keys(RECORD_NOTES);
    expect(hashes).toHaveLength(3);
    for (const hash of hashes) {
      expect(recordNote(`0x${hash.slice(2).toUpperCase()}`)).toContain("Not counted");
    }
    expect(recordNote(`0x${"0".repeat(64)}`)).toBeUndefined();
  });
});
