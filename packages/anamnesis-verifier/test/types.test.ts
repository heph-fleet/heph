import { describe, expect, it } from "bun:test";
import {
  ANAMNESIS_EVENT_TYPE,
  EVENT_NAME_BY_CODE,
  EVIDENCE_LEVEL,
  evidenceForEventType,
} from "../src/types";

describe("event type codes", () => {
  it("has one unique code per name and a name for every code", () => {
    const codes = Object.values(ANAMNESIS_EVENT_TYPE);
    expect(new Set(codes).size).toBe(codes.length);
    for (const [name, code] of Object.entries(ANAMNESIS_EVENT_TYPE)) {
      expect(EVENT_NAME_BY_CODE[code as keyof typeof EVENT_NAME_BY_CODE]).toBe(name as never);
    }
  });

  it("keeps the earlier codes where they were and adds Hire at 21-26", () => {
    expect(ANAMNESIS_EVENT_TYPE.VENDOR_PURCHASE).toBe(20);
    expect([
      ANAMNESIS_EVENT_TYPE.JOB_FUNDED,
      ANAMNESIS_EVENT_TYPE.JOB_DELIVERED,
      ANAMNESIS_EVENT_TYPE.JOB_RELEASED,
      ANAMNESIS_EVENT_TYPE.JOB_REFUNDED,
      ANAMNESIS_EVENT_TYPE.JOB_DISPUTED,
      ANAMNESIS_EVENT_TYPE.JOB_RESOLVED,
    ]).toEqual([21, 22, 23, 24, 25, 26]);
  });

  it("derives Hire job events from contract logs, so they are enforced, never attested", () => {
    for (const code of [21, 22, 23, 24, 25, 26] as const) {
      expect(evidenceForEventType(code)).toBe(EVIDENCE_LEVEL.ENFORCED);
    }
  });
});
