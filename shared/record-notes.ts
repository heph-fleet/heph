// Notes shown next to specific Anamnesis records. The records themselves are never changed.

/** Keyed by record hash. */
const NOT_COUNTED = "No matching onchain transaction. Not counted in the machine record.";

export const RECORD_NOTES: Readonly<Record<string, string>> = {
  // REF-001 #63, #71, #83
  "0x47d548443db9f1ffde56244b82ccbc239171003ddf5519ab4f3e383a98c97558": NOT_COUNTED,
  "0x55780cd15597e2d31f96ae06fc39f59b47efd52a4e63e2d13ce5d1ea85b6386f": NOT_COUNTED,
  "0x2a47c3060c94cd0859c63fd2478dba1fadda797376596d2904a0c707de9eb7c2": NOT_COUNTED,
};

export const recordNote = (recordHash: string): string | undefined =>
  RECORD_NOTES[recordHash.toLowerCase()];
