/**
 * Payment addresses of Bazaar vendors, per chain. Kept apart from `addresses.ts`, which is
 * generated from our own broadcasts. Add an address only after checking it on the explorer.
 */
export const VENDOR_ADDRESSES: Readonly<
  Record<number, Readonly<Record<string, readonly `0x${string}`[]>>>
> = {
  4663: {
    texel: ["0x0F9Ca8534Fe3E2282d3E483861319381219445f0"],
    offrouter: ["0x83729882916358BA0136999eD05F64F63E7CE0bb"],
    // Read live from TensorGrid's own public, unauthenticated `GET /api/v1/health` (10 Dec 2026),
    // matching `heph-tensorgrid-brief.md`'s own claim. See shared/config/tensorgrid.ts.
    tensorgrid: ["0x787b6dDE608ce1AF50789b39825234E398715b51"],
  },
};
