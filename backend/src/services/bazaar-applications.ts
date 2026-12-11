/**
 * Vendor applications for the Bazaar. They reach the HEPH team only; nothing here is public.
 */
import { randomUUID } from "node:crypto";
import { isAddress } from "viem";
import { APP_SCHEMA, pool } from "../db/connection";

export interface BazaarApplication {
  projectName: string;
  website: string;
  xHandle: string;
  contact: string;
  service: string;
  price: string;
  payAddress: string;
  payMode: "TOPUP_CONTRACT" | "DIRECT_PER_ITEM";
  smartAccountTransfer: boolean;
  erc1271: boolean;
  stopKeyApi: boolean;
}

export interface StoredApplication extends BazaarApplication {
  id: string;
  createdAt: string;
}

export interface ApplicationStore {
  add(application: BazaarApplication): Promise<string>;
  list(): Promise<StoredApplication[]>;
}

const TEXT_LIMITS = {
  projectName: 80,
  website: 200,
  xHandle: 50,
  contact: 120,
  service: 600,
  price: 200,
  payAddress: 42,
} as const;

/** The cleaned application, or the name of the first field that is not acceptable. */
export function parseApplication(
  input: unknown,
): { ok: true; value: BazaarApplication } | { ok: false; field: string } {
  const body = (input ?? {}) as Record<string, unknown>;
  const text = {} as Record<keyof typeof TEXT_LIMITS, string>;
  for (const [field, max] of Object.entries(TEXT_LIMITS)) {
    const value = typeof body[field] === "string" ? (body[field] as string).trim() : "";
    if (value.length > max || (!value && field !== "xHandle")) return { ok: false, field };
    text[field as keyof typeof TEXT_LIMITS] = value;
  }
  if (!/^https:\/\/[^\s]+\.[^\s]+$/.test(text.website)) return { ok: false, field: "website" };
  if (!isAddress(text.payAddress)) return { ok: false, field: "payAddress" };
  const { payMode } = body;
  if (payMode !== "TOPUP_CONTRACT" && payMode !== "DIRECT_PER_ITEM") {
    return { ok: false, field: "payMode" };
  }
  return {
    ok: true,
    value: {
      ...text,
      payMode,
      smartAccountTransfer: body.smartAccountTransfer === true,
      erc1271: body.erc1271 === true,
      stopKeyApi: body.stopKeyApi === true,
    },
  };
}

export function createPgApplicationStore(): ApplicationStore {
  const table = `"${APP_SCHEMA}".bazaar_applications`;
  return {
    async add(application) {
      const id = randomUUID();
      await pool.query(`insert into ${table} (id, application) values ($1, $2)`, [
        id,
        JSON.stringify(application),
      ]);
      return id;
    },
    async list() {
      const { rows } = await pool.query(
        `select id, application, created_at from ${table} order by created_at desc limit 200`,
      );
      return rows.map((row) => ({
        ...(row.application as BazaarApplication),
        id: row.id as string,
        createdAt: (row.created_at as Date).toISOString(),
      }));
    },
  };
}
