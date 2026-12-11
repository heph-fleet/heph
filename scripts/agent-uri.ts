/**
 * Machine metadata is stored inside the ERC-8004 agent URI itself (a `data:` URI), so it does
 * not depend on any domain: nobody who controls a web server can change what a machine says.
 */
import {
  HISTOR_AGENT_URI_PREFIX,
  HISTOR_MAX_AGENT_URI_LENGTH,
  decodeAgentMetadata,
} from "../packages/anamnesis-verifier/src";

export function buildAgentDataUri(metadata: Record<string, unknown>): string {
  const encoded = Buffer.from(JSON.stringify(metadata), "utf8").toString("base64");
  const uri = `${HISTOR_AGENT_URI_PREFIX}${encoded}`;
  if (uri.length > HISTOR_MAX_AGENT_URI_LENGTH) throw new Error("Agent metadata is too large");
  return uri;
}

/**
 * `setAgentUri` replaces the whole value. This keeps the `heph` block (the Histor witness key)
 * that is already on-chain, so updating the metadata never removes it.
 */
export function buildReplacementAgentUri(
  metadata: Record<string, unknown>,
  currentUri: string,
): string {
  const current = decodeAgentMetadata(currentUri);
  return buildAgentDataUri(current?.heph ? { ...metadata, heph: current.heph } : metadata);
}
