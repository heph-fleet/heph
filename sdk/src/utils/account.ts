/**
 * Random 256-bit machine account salt (SEC-FIX-01).
 *
 * Machine Account address = CREATE2(factory, salt, hash(owner, sessionKey, validUntil, validAfter)).
 * With a fixed salt (e.g. 0), anyone who knows the operator and signer addresses can compute
 * the account address and register it first in `MachineRegistry` (the contract does not verify
 * account consent). A random salt makes the address unguessable until the operator reveals it.
 *
 * Fail-closed: if the CSPRNG is unavailable, it throws an error. There is no fallback to `Math.random`.
 */
export function randomAccountSalt(): bigint {
  const g = globalThis as unknown as {
    crypto?: { getRandomValues?: <T extends ArrayBufferView>(array: T) => T };
  };
  if (!g.crypto?.getRandomValues) {
    throw new Error(
      "CSPRNG (globalThis.crypto.getRandomValues) is unavailable; a random account salt cannot be generated (SEC-FIX-01).",
    );
  }

  const bytes = new Uint8Array(32);
  g.crypto.getRandomValues(bytes);

  let salt = 0n;
  for (const byte of bytes) {
    salt = (salt << 8n) | BigInt(byte);
  }
  // Probability 2^-256, but salt 0 is the old guessable default value: reject.
  if (salt === 0n) {
    throw new Error("CSPRNG produced a zero salt; retry (SEC-FIX-01).");
  }
  return salt;
}
