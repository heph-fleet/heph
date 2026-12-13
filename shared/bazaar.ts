// Listings shared by /bazaar and the vendor pages.
//
// Rules, checked when this module loads (so a build fails on a broken entry):
// - LIVE needs at least one proof transaction, for a vendor and for a listing.
// - A proof transaction is a payment made by a machine's own account.
// - Payment addresses come from `./contracts/vendors`.
// - A logo is shown only when the vendor approved it.
import { stringToHex } from "viem";
import { VENDOR_ADDRESSES } from "./contracts/vendors";

export const BAZAAR_CHAIN_ID = 4663;

/** The key of a vendor in a machine account: its id as text in 32 bytes. */
export const vendorKey = (id: string) => stringToHex(id, { size: 32 });

export type PayMode = "TOPUP_CONTRACT" | "DIRECT_PER_ITEM" | "X402_RAIL";
export type ListingStatus = "LIVE" | "TESTING" | "PLANNED";
export const LISTING_CATEGORIES = [
  "compute",
  "inference",
  "voice",
  "data",
  "energy",
  "other",
] as const;
export type ListingCategory = (typeof LISTING_CATEGORIES)[number];

export interface Vendor {
  id: string;
  name: string;
  website: string;
  xHandle?: string;
  description: string;
  payAddresses: `0x${string}`[];
  payMode: PayMode;
  status: ListingStatus;
  proofTxs: string[];
  logoApproved: boolean;
  /** Path under /public, shown only when logoApproved is true. */
  logo?: string;
  termsUrl?: string;
  /** The vendor returns receipts signed by its enclave, which HEPH verifies. */
  signsReceipts?: boolean;
  /** Whether HEPH can stop the vendor's API key by itself when the machine is frozen. */
  stopKeyApi?: boolean;
}

export interface Listing {
  vendorId: string;
  id: string;
  title: string;
  whatRobotGets: string;
  /** Text, not a price promise. */
  price: string;
  minTopup?: string;
  category: ListingCategory;
  status: ListingStatus;
  proofTxs: string[];
}

const addressesOf = (id: string) => [...(VENDOR_ADDRESSES[BAZAAR_CHAIN_ID]?.[id] ?? [])];

export const vendors: Vendor[] = [
  {
    id: "texel",
    name: "Texel",
    website: "https://texel.run",
    description: "Voice and GPU services, paid with USDG credits.",
    payAddresses: addressesOf("texel"),
    payMode: "TOPUP_CONTRACT",
    status: "LIVE",
    proofTxs: ["0xf2f367d7018a30375173a70df4faa8d76127f43f2c00c26562909d75cbec6f05"],
    logoApproved: true,
    logo: "/brand/vendors/texel.jpg",
    // Stopping a Texel key needs the account's sign-in session, which HEPH does not keep.
    stopKeyApi: false,
  },
  {
    id: "offrouter",
    name: "OffRouter",
    website: "https://offrouter.org",
    description: "Private inference with receipts signed inside the enclave.",
    payAddresses: addressesOf("offrouter"),
    payMode: "TOPUP_CONTRACT",
    status: "LIVE",
    proofTxs: ["0x5152856ce1063e246340bbbdcdb2d9825f15d736ad628fbf7f9698625ba52144"],
    logoApproved: true,
    logo: "/brand/vendors/offrouter.jpg",
    stopKeyApi: true,
    signsReceipts: true,
  },
  {
    id: "tensorgrid",
    name: "TensorGrid",
    website: "https://tensorgrid.run",
    xHandle: "runtensorgrid",
    description:
      "GPU, AI model and quantum jobs, paid in USDG; every receipt's hash is anchored onchain and can be recomputed independently.",
    payAddresses: addressesOf("tensorgrid"),
    payMode: "TOPUP_CONTRACT",
    status: "LIVE",
    proofTxs: ["0xd590a53dc84f0178eadc176bb409493bf77defb3dcc7b1da3c1653b75d093344"],
    logoApproved: true,
    logo: "/brand/vendors/tensorgrid.jpg",
    // TensorGrid reads the machine registry's freeze status itself before every spend from
    // credits; HEPH does not push a stop call the way it does for OffRouter.
    stopKeyApi: false,
  },
];

export const listings: Listing[] = [
  {
    vendorId: "texel",
    id: "texel-voice",
    title: "Voice (text-to-speech)",
    whatRobotGets: "The robot speaks a line it paid for.",
    price: "Paid from Texel credits, at the vendor's listed rate.",
    minTopup: "0.01 USDG",
    category: "voice",
    status: "LIVE",
    proofTxs: ["0xf2f367d7018a30375173a70df4faa8d76127f43f2c00c26562909d75cbec6f05"],
  },
  {
    vendorId: "offrouter",
    id: "offrouter-private-inference",
    title: "Private inference",
    whatRobotGets: "An answer from a model in an enclave, with a signed receipt.",
    price: "Paid from OffRouter credit, at the vendor's listed rate.",
    category: "inference",
    status: "LIVE",
    proofTxs: ["0x5152856ce1063e246340bbbdcdb2d9825f15d736ad628fbf7f9698625ba52144"],
  },
  {
    vendorId: "tensorgrid",
    id: "tensorgrid-random-draw",
    title: "Verifiable random draw",
    whatRobotGets:
      "A random pick, shuffle, dice roll or coin flip, with a receipt hash it can recompute itself.",
    price: "0.0022 USDG per draw (simulator backend), paid from TensorGrid credit.",
    minTopup: "0.01 USDG",
    category: "compute",
    status: "LIVE",
    proofTxs: ["0xd590a53dc84f0178eadc176bb409493bf77defb3dcc7b1da3c1653b75d093344"],
  },
];

const TX = /^0x[0-9a-fA-F]{64}$/;
const SLUG = /^[a-z0-9][a-z0-9-]{1,30}$/;

export function assertValidBazaar(allVendors: Vendor[], allListings: Listing[]): void {
  const fail = (what: string) => {
    throw new Error(`Bazaar config: ${what}`);
  };
  const proofs = (id: string, status: ListingStatus, txs: string[]) => {
    if (txs.some((tx) => !TX.test(tx))) fail(`${id} has a malformed proof transaction`);
    if (status === "LIVE" && txs.length === 0) fail(`${id} is LIVE without a proof transaction`);
  };
  const seen = new Set<string>();
  const unique = (id: string) => {
    if (!SLUG.test(id)) fail(`"${id}" is not a valid id`);
    if (seen.has(id)) fail(`the id ${id} is used twice`);
    seen.add(id);
  };

  for (const vendor of allVendors) {
    unique(vendor.id);
    if (vendor.id === "apply") fail(`"apply" is taken by the application page`);
    proofs(vendor.id, vendor.status, vendor.proofTxs);
    const known = addressesOf(vendor.id).map((a) => a.toLowerCase());
    if (vendor.payAddresses.length === 0) fail(`${vendor.id} has no payment address`);
    if (vendor.payAddresses.some((a) => !known.includes(a.toLowerCase()))) {
      fail(`${vendor.id} has an address that is not in the vendor registry`);
    }
    if (vendor.payMode === "X402_RAIL") fail(`${vendor.id}: the x402 rail is not allowed`);
  }
  for (const listing of allListings) {
    unique(listing.id);
    const vendor = allVendors.find((v) => v.id === listing.vendorId);
    if (!vendor) fail(`${listing.id} belongs to no vendor`);
    proofs(listing.id, listing.status, listing.proofTxs);
    if (listing.status === "LIVE" && vendor!.status !== "LIVE") {
      fail(`${listing.id} is LIVE while its vendor is not`);
    }
  }
}

assertValidBazaar(vendors, listings);
