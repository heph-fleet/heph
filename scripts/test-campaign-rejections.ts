import app from "../backend/src/app";
import { privateKeyToAccount } from "viem/accounts";

interface TestResult {
  scenario: string;
  expectedCode: string;
  actualCode: string;
  status: number;
  message: string;
  passed: boolean;
}

const results: TestResult[] = [];

async function recordTest(scenario: string, expectedCode: string, fn: () => Promise<Response>) {
  try {
    const res = await fn();
    const json = (await res.json()) as any;
    const actualCode = json.code || (json.ok ? "SUCCESS" : "UNKNOWN_ERROR");
    const message = json.error || json.message || JSON.stringify(json);
    const passed = actualCode === expectedCode;

    results.push({
      scenario,
      expectedCode,
      actualCode,
      status: res.status,
      message,
      passed,
    });
  } catch (err: any) {
    results.push({
      scenario,
      expectedCode,
      actualCode: "EXCEPTION",
      status: 500,
      message: err.message,
      passed: false,
    });
  }
}

async function runRejectionTests() {
  process.env.MOCK_ONCHAIN_CAMPAIGN = "true";

  console.log("================================================================================");
  console.log("   HEPH MACHINE PASSPORT CAMPAIGN — AUTOMATED REJECTION CODE TEST SUITE");
  console.log("   Verification against Dev Brief Requirements & Anti-Sybil Security Rails");
  console.log("================================================================================\n");

  const validAccount = privateKeyToAccount(
    "0x4f3edf983ac636a65a842ce7c78d9aa706d3b113bce9c46f30d7d21715b23b1d",
  ); // Registered Operator Address
  process.env.MOCK_VALID_OPERATOR = validAccount.address;

  const nonOperatorAccount = privateKeyToAccount(
    "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  ); // Non-Operator Address

  // 1. NOT_OPERATOR
  await recordTest("1. Non-Operator Wallet Signing", "NOT_OPERATOR", async () => {
    const nonceRes = await app.request("/v1/campaign/nonce");
    const { nonce } = (await nonceRes.json()) as any;
    const machineId = "0x3d3e122788f9ef4df923b71b39fea1b162bccc9a97386520290883feeaf4bc4e";
    const message = `Sign in to HEPH Machine Passport Campaign:\nCampaign: heph-passport-2026-11\nMachine ID: ${machineId}\nNonce: ${nonce}`;
    const signature = await nonOperatorAccount.signMessage({ message });

    return app.request("/v1/campaign/submit", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": "172.16.0.1",
      },
      body: JSON.stringify({
        tier: "passport",
        machineId,
        operatorWallet: nonOperatorAccount.address,
        name: "Intruder User",
        email: "intruder@fake-operator.org",
        xHandle: "@intruder_test",
        nonce,
        message,
        signature,
      }),
    });
  });

  // 2. MACHINE_NOT_FOUND
  await recordTest("2. Non-Existent Machine ID", "MACHINE_NOT_FOUND", async () => {
    const nonceRes = await app.request("/v1/campaign/nonce");
    const { nonce } = (await nonceRes.json()) as any;
    const machineId = "0x0000000000000000000000000000000000000000000000000000000000000001";
    const message = `Sign in to HEPH Machine Passport Campaign:\nCampaign: heph-passport-2026-11\nMachine ID: ${machineId}\nNonce: ${nonce}`;
    const signature = await validAccount.signMessage({ message });

    return app.request("/v1/campaign/submit", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": "172.16.0.2",
      },
      body: JSON.stringify({
        tier: "passport",
        machineId,
        operatorWallet: validAccount.address,
        name: "Legit Operator",
        email: "legit@test-operator.org",
        xHandle: "@legit_test",
        nonce,
        message,
        signature,
      }),
    });
  });

  // 3. REGISTERED_BEFORE_CAMPAIGN
  await recordTest("3. Registered Before Campaign", "REGISTERED_BEFORE_CAMPAIGN", async () => {
    process.env.TEST_ENFORCE_REGISTERED_TIME = "true";

    const nonceRes = await app.request("/v1/campaign/nonce");
    const { nonce } = (await nonceRes.json()) as any;
    const machineId = "0x1111111111111111111111111111111111111111111111111111111111111111"; // Mocked timestamp < campaign opens
    const message = `Sign in to HEPH Machine Passport Campaign:\nCampaign: heph-passport-2026-11\nMachine ID: ${machineId}\nNonce: ${nonce}`;
    const signature = await validAccount.signMessage({ message });

    const res = await app.request("/v1/campaign/submit", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": "172.16.0.3",
      },
      body: JSON.stringify({
        tier: "passport",
        machineId,
        operatorWallet: validAccount.address,
        name: "Old Machine Owner",
        email: "old_machine@operator.org",
        xHandle: "@old_machine",
        nonce,
        message,
        signature,
      }),
    });

    delete process.env.TEST_ENFORCE_REGISTERED_TIME;
    return res;
  });

  // 4. DUPLICATE_ENTRY
  await recordTest("4. Duplicate Entry Prevention", "DUPLICATE_ENTRY", async () => {
    const machineId = "0x3d3e122788f9ef4df923b71b39fea1b162bccc9a97386520290883feeaf4bc4e";

    // 1st submission
    const nonce1Res = await app.request("/v1/campaign/nonce");
    const { nonce: nonce1 } = (await nonce1Res.json()) as any;
    const message1 = `Sign in to HEPH Machine Passport Campaign:\nCampaign: heph-passport-2026-11\nMachine ID: ${machineId}\nNonce: ${nonce1}`;
    const sig1 = await validAccount.signMessage({ message: message1 });

    await app.request("/v1/campaign/submit", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": "172.16.0.40",
      },
      body: JSON.stringify({
        tier: "passport",
        machineId,
        operatorWallet: validAccount.address,
        name: "Participant One",
        email: "primary@operator.org",
        xHandle: "@primary_op",
        nonce: nonce1,
        message: message1,
        signature: sig1,
      }),
    });

    // 2nd submission (Attempting duplicate machineId)
    const nonce2Res = await app.request("/v1/campaign/nonce");
    const { nonce: nonce2 } = (await nonce2Res.json()) as any;
    const message2 = `Sign in to HEPH Machine Passport Campaign:\nCampaign: heph-passport-2026-11\nMachine ID: ${machineId}\nNonce: ${nonce2}`;
    const sig2 = await validAccount.signMessage({ message: message2 });

    return app.request("/v1/campaign/submit", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": "172.16.0.41",
      },
      body: JSON.stringify({
        tier: "passport",
        machineId,
        operatorWallet: validAccount.address,
        name: "Participant Clone",
        email: "secondary@operator.org",
        xHandle: "@secondary_op",
        nonce: nonce2,
        message: message2,
        signature: sig2,
      }),
    });
  });

  // 5. INVALID_TIER
  await recordTest("5. Invalid / Full Tier Gate", "INVALID_TIER", async () => {
    return app.request("/v1/campaign/submit", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": "172.16.0.5",
      },
      body: JSON.stringify({
        tier: "non_existent_tier",
      }),
    });
  });

  // 6. CAMPAIGN_CLOSED
  await recordTest("6. Post-Deadline Submission Gate", "CAMPAIGN_CLOSED", async () => {
    process.env.TEST_CAMPAIGN_CLOSED = "true";
    const res = await app.request("/v1/campaign/submit", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": "172.16.0.6",
      },
      body: JSON.stringify({
        tier: "passport",
        machineId: "0x3d3e122788f9ef4df923b71b39fea1b162bccc9a97386520290883feeaf4bc4e",
        operatorWallet: validAccount.address,
        name: "Late Participant",
        email: "late@operator.org",
        xHandle: "@late_op",
      }),
    });
    delete process.env.TEST_CAMPAIGN_CLOSED;
    return res;
  });

  // 7. RATE_LIMITED
  await recordTest("7. Anti-Spam IP Rate Limiting (3x/hr)", "RATE_LIMITED", async () => {
    const fixedIp = "198.51.100.99";
    for (let i = 0; i < 3; i++) {
      await app.request("/v1/campaign/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": fixedIp },
        body: JSON.stringify({ tier: "invalid" }),
      });
    }

    return app.request("/v1/campaign/submit", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": fixedIp },
      body: JSON.stringify({ tier: "passport" }),
    });
  });

  // 8. BOT_DETECTED (Invisible Honeypot Trap)
  await recordTest("8. Invisible Honeypot Anti-Bot Trap", "BOT_DETECTED", async () => {
    return app.request("/v1/campaign/submit", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": "172.16.0.8",
      },
      body: JSON.stringify({
        tier: "passport",
        machineId: "0x3d3e122788f9ef4df923b71b39fea1b162bccc9a97386520290883feeaf4bc4e",
        operatorWallet: validAccount.address,
        honeypot: "https://spam-bot-automated-field.com",
      }),
    });
  });

  // Print Formatted Report Table
  console.log(
    "\n| No | Test Scenario | Expected Code | Received Code | HTTP | Evidence / Server Message | Status |",
  );
  console.log("|---|---|---|---|---|---|---|");
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    const statusIcon = r.passed ? "✅ PASS" : "❌ FAIL";
    const cleanMsg = r.message.replace(/\|/g, "-").slice(0, 50);
    console.log(
      `| ${i + 1} | ${r.scenario} | \`${r.expectedCode}\` | \`${r.actualCode}\` | ${r.status} | ${cleanMsg} | ${statusIcon} |`,
    );
  }

  const allPassed = results.every((r) => r.passed);
  console.log("\n================================================================================");
  if (allPassed) {
    console.log(`✅ RESULT: ALL REJECTION TESTS PASSED (${results.length}/${results.length}) 100%`);
  } else {
    console.log(`⚠️ RESULT: SOME TESTS REQUIRE ADJUSTMENTS`);
  }
  console.log("================================================================================\n");
}

runRejectionTests().catch(console.error);
