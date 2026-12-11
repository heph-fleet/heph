import {
  generateEip3009Nonce,
  getUsdgContractAddress,
  getUsdgDomain,
  signEip3009Authorization,
  verifyEip3009Signature,
} from "./eip3009";

export async function runEip3009Spike() {
  console.log("=== HEPH Phase 0: EIP-3009 Payment Spike (Robinhood Chain Mainnet) ===");

  // 1. Resolve USDG Address
  const mainnetUsdg = getUsdgContractAddress(4663);
  console.log(`[1] Mainnet USDG SSOT Address: ${mainnetUsdg}`);
  if (mainnetUsdg.toLowerCase() !== "0x5fc5360d0400a0fd4f2af552add042d716f1d168") {
    throw new Error(`Unexpected USDG mainnet address: ${mainnetUsdg}`);
  }

  // 2. Domain Separator Verification
  const domain = getUsdgDomain(4663);
  console.log(`[2] EIP-712 Domain:`, JSON.stringify(domain, null, 2));

  // 3. Test Machine Key (Ephemeral spike key)
  const testKey =
    (process.env.REF_001_SESSION_KEY as Hex) ||
    "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a";
  const dummyTexelMerchant = "0x8E358e4b9135B99e501bA38391076293E7f2457D";
  const amountUsdg = 10000n; // 0.01 USDG (6 decimals)
  const nonce = generateEip3009Nonce();

  console.log(`[3] Generated 32-byte Nonce: ${nonce}`);

  // 4. Sign Authorization
  const signed = await signEip3009Authorization({
    privateKey: testKey,
    to: dummyTexelMerchant,
    value: amountUsdg,
    nonce,
    chainId: 4663,
  });

  console.log(`[4] Signed Authorization:`);
  console.log(`    From:   ${signed.authorization.from}`);
  console.log(`    To:     ${signed.authorization.to}`);
  console.log(
    `    Value:  ${signed.authorization.value} (${Number(signed.authorization.value) / 1e6} USDG)`,
  );
  console.log(`    v:      ${signed.signature.v}`);
  console.log(`    r:      ${signed.signature.r}`);
  console.log(`    s:      ${signed.signature.s}`);

  // 5. Verify Cryptographic Recovery
  const result = await verifyEip3009Signature(signed);
  console.log(`[5] Signature Verification: ${result.valid ? "PASSED (ECDSA Match)" : "FAILED"}`);
  if (!result.valid) {
    throw new Error(`Verification failed: ${result.error}`);
  }

  console.log("=== Phase 0 Spike: EIP-3009 Verification Successful ===");
}

if (import.meta.main) {
  runEip3009Spike().catch((err) => {
    console.error("Spike failed with error:", err);
    process.exit(1);
  });
}
