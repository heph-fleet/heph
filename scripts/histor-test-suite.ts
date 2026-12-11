/**
 * The eight acceptance tests of the HEPH v1.7 "Histor" brief, run against a live API.
 * It never sends a blockchain transaction. It does write witness statements (including
 * deliberately rejected ones) into the machine's append-only record.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Address, Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import {
  ANAMNESIS_EVENT_TYPE,
  HISTOR_MAX_WITNESS_SEQ,
  buildWitnessTypedData,
  computeWitnessPayloadHash,
  createAnamnesisRpcProviders,
  verifySingleRecordProof,
  type HistorReport,
  type HistorWitnessKind,
} from "../packages/anamnesis-verifier/src";

export type TestStatus = "PASS" | "FAIL" | "MANUAL" | "SKIPPED";

export interface TestResult {
  id: number;
  title: string;
  status: TestStatus;
  evidence: string[];
}

export interface HistorSuiteConfig {
  apiBaseUrl: string;
  rpcUrl: string;
  chainId: number;
  machineId: Hex;
  machineRegistry: Address;
  anchorAddress: Address;
  witness: PrivateKeyAccount;
  /** The operator's `setAgentUri` transaction carrying the witness key. */
  registrationTx: Hex;
  anchorTimeoutMs: number;
  pollMs: number;
  firmwareVersion: string;
  explorerTxUrl?: (hash: string) => string;
  log: (line: string) => void;
}

const FACT_TYPES = {
  paymentsSettled: ANAMNESIS_EVENT_TYPE.PAYMENT_SETTLED,
  paymentsRejected: ANAMNESIS_EVENT_TYPE.PAYMENT_REJECTED,
  freezes: ANAMNESIS_EVENT_TYPE.FROZEN,
  unfreezes: ANAMNESIS_EVENT_TYPE.UNFROZEN,
  sentinelTriggers: ANAMNESIS_EVENT_TYPE.SENTINEL_TRIGGER,
  witnessRejections: ANAMNESIS_EVENT_TYPE.WITNESS_REJECTED,
} as const;

class TestFailure extends Error {}

function expect(condition: unknown, message: string): asserts condition {
  if (!condition) throw new TestFailure(message);
}

export async function runHistorSuite(config: HistorSuiteConfig): Promise<TestResult[]> {
  const api = config.apiBaseUrl.replace(/\/+$/, "");
  const results: TestResult[] = [];
  const { rootProvider } = createAnamnesisRpcProviders({
    rpcUrl: config.rpcUrl,
    anchorAddress: config.anchorAddress,
    chainId: config.chainId,
  });
  const tx = (hash: string) => config.explorerTxUrl?.(hash) ?? hash;

  async function getJson(path: string) {
    const response = await fetch(`${api}${path}`, { cache: "no-store" });
    return { status: response.status, body: (await response.json().catch(() => null)) as any };
  }

  async function postJson(path: string, payload: unknown) {
    const response = await fetch(`${api}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return { status: response.status, body: (await response.json().catch(() => null)) as any };
  }

  /** Polls the full record until `check` returns a value or the timeout passes. */
  async function waitForRecord<T>(
    what: string,
    check: (record: any) => T | undefined | Promise<T | undefined>,
    timeoutMs: number,
  ): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const { status, body } = await getJson(`/v1/histor/${config.machineId}/record`);
      if (status === 200) {
        const value = await check(body.data);
        if (value !== undefined) return value;
      }
      if (Date.now() > deadline) {
        throw new TestFailure(`Timed out waiting for ${what} (last HTTP ${status})`);
      }
      await new Promise((resolve) => setTimeout(resolve, config.pollMs));
    }
  }

  async function send(
    signer: PrivateKeyAccount,
    witnessSeq: number,
    kind: HistorWitnessKind,
    report: HistorReport,
  ) {
    const statement = {
      machineId: config.machineId,
      witnessSeq,
      timestamp: Math.floor(Date.now() / 1000),
      kind,
      payloadHash: computeWitnessPayloadHash(report),
    };
    const signature = await signer.signTypedData(
      buildWitnessTypedData({
        chainId: config.chainId,
        machineRegistry: config.machineRegistry,
        statement,
      }),
    );
    return postJson("/v1/histor/witness", { ...statement, payload: report, signature });
  }

  async function proofOf(record: any, seq: number) {
    if (record.proofs[String(seq)]) return record.proofs[String(seq)];
    const { body } = await getJson(`/v1/memory/${config.machineId}/${seq}/proof`);
    return body?.data;
  }

  /** A rejection record for `reason` written in the hour of `since` (they are hourly bounded). */
  function findRejection(reason: string, since: number) {
    const hourStart = Math.floor(since / 3600) * 3600;
    return async (record: any) => {
      for (const seq of [...record.enforced.witnessRejections.seqs].reverse()) {
        const bundle = await proofOf(record, seq);
        if (
          bundle?.record.canonicalPayload?.reason === reason &&
          bundle.record.timestamp >= hourStart
        ) {
          return seq as number;
        }
      }
      return undefined;
    };
  }

  async function test(
    id: number,
    title: string,
    run: (evidence: string[]) => Promise<TestStatus | void>,
  ) {
    const evidence: string[] = [];
    let status: TestStatus;
    try {
      status = (await run(evidence)) ?? "PASS";
    } catch (error) {
      status = "FAIL";
      evidence.push(error instanceof Error ? error.message : String(error));
    }
    results.push({ id, title, status, evidence });
    config.log(`Test ${id} ${status.padEnd(6)} ${title}`);
  }

  const recordTimeout = Math.min(config.anchorTimeoutMs, 120_000);
  let nextSeq: number | null = null;

  await test(1, "Register the witness key", async (evidence) => {
    const { status, body } = await postJson("/v1/histor/witness-key", {
      machineId: config.machineId,
      txHash: config.registrationTx,
    });
    expect(
      status === 201 || status === 200,
      `Registration HTTP ${status} ${body?.error?.code ?? ""}`,
    );
    expect(
      body.data.witnessAddress.toLowerCase() === config.witness.address.toLowerCase(),
      "The registered key is not the key file used for this run",
    );
    evidence.push(`Registration tx: ${tx(config.registrationTx)} (${body.data.status})`);
    const seq = await waitForRecord(
      "the WITNESS_KEY_REGISTERED record",
      (r) =>
        r.witnessKey?.registeredTx?.toLowerCase() === config.registrationTx.toLowerCase()
          ? (r.witnessKey.seq as number)
          : undefined,
      recordTimeout,
    );
    evidence.push(`Anamnesis record #${seq} WITNESS_KEY_REGISTERED`);
  });

  // Runs before test 2: the server answers a skipped sequence with the expected one.
  await test(4, "Skipped witnessSeq is rejected", async (evidence) => {
    const { status, body } = await send(config.witness, HISTOR_MAX_WITNESS_SEQ, "HEALTH_REPORT", {
      status: "ok",
      uptimeSeconds: 0,
    });
    expect(status === 409 && body?.error?.code === "SEQ_OUT_OF_ORDER", `Got HTTP ${status}`);
    nextSeq = body.error.expectedSeq;
    evidence.push(`HTTP 409 SEQ_OUT_OF_ORDER, expectedSeq ${nextSeq}`);
  });

  await test(
    2,
    "Firmware and health reports become anchored ATTESTED records",
    async (evidence) => {
      expect(nextSeq !== null, "The next witnessSeq is unknown (test 4 failed)");
      const health: HistorReport = {
        status: "ok",
        uptimeSeconds: Math.floor(process.uptime()) + 1,
      };
      const first = await send(config.witness, nextSeq, "FIRMWARE_REPORTED", {
        firmwareVersion: config.firmwareVersion,
      });
      expect(
        first.status === 202,
        `Firmware HTTP ${first.status} ${first.body?.error?.code ?? ""}`,
      );
      const second = await send(config.witness, nextSeq + 1, "HEALTH_REPORT", health);
      expect(
        second.status === 202,
        `Health HTTP ${second.status} ${second.body?.error?.code ?? ""}`,
      );
      nextSeq += 2;
      evidence.push("Both statements accepted (HTTP 202). Waiting for the next anchor.");

      const anchored = await waitForRecord(
        "both reports to be anchored",
        (r) => {
          const { latestFirmware: f, latestHealth: h } = r.attested;
          return f?.anchored &&
            h?.anchored &&
            f.report?.firmwareVersion === config.firmwareVersion &&
            h.report?.uptimeSeconds === health.uptimeSeconds
            ? { firmware: f.seq, health: h.seq, anchor: r.latestAnchor }
            : undefined;
        },
        config.anchorTimeoutMs,
      );
      evidence.push(`ATTESTED records #${anchored.firmware} and #${anchored.health}`);
      evidence.push(`Epoch ${anchored.anchor.epoch}, anchor tx: ${tx(anchored.anchor.txHash)}`);
    },
  );

  await test(3, "Wrong key is rejected and recorded", async (evidence) => {
    const since = Math.floor(Date.now() / 1000);
    const stranger = privateKeyToAccount(generatePrivateKey());
    const { status, body } = await send(stranger, nextSeq ?? 1, "HEALTH_REPORT", {
      status: "ok",
      uptimeSeconds: 1,
    });
    expect(status === 401 && body?.error?.code === "BAD_SIGNATURE", `Got HTTP ${status}`);
    evidence.push("HTTP 401 BAD_SIGNATURE");
    const seq = await waitForRecord(
      "a WITNESS_REJECTED record",
      findRejection("BAD_SIGNATURE", since),
      recordTimeout,
    );
    evidence.push(
      `WITNESS_REJECTED record #${seq} (one per machine, reason and hour; it may come from an earlier attempt in this hour)`,
    );
  });

  await test(5, "Record API figures and proofs match AnamnesisAnchor", async (evidence) => {
    const { status, body } = await getJson(`/v1/histor/${config.machineId}/record`);
    expect(status === 200, `Record HTTP ${status}`);
    const record = body.data;
    let verified = 0;
    let pending = 0;
    for (const [name, type] of Object.entries(FACT_TYPES)) {
      const fact = record.enforced[name];
      expect(fact.count === fact.seqs.length, `${name}: count does not match seqs`);
      evidence.push(`${name}: ${fact.count} [${fact.seqs.join(", ")}]`);
      for (const seq of fact.seqs) {
        const bundle = await proofOf(record, seq);
        // A Sentinel freeze also counts as a Sentinel trigger.
        const sentinelFreeze =
          name === "sentinelTriggers" && bundle?.record.type === ANAMNESIS_EVENT_TYPE.FROZEN;
        expect(
          bundle?.record.type === type || sentinelFreeze,
          `${name}: record #${seq} has a different type`,
        );
      }
    }
    const seqs = new Set<number>(Object.keys(record.proofs).map(Number));
    expect(seqs.size > 0, "No proofs returned");
    for (const seq of seqs) {
      const bundle = record.proofs[String(seq)];
      const report = await verifySingleRecordProof(bundle, { rootProvider, allowUnanchored: true });
      expect(report.status === "VALID", `Record #${seq}: ${report.reason}`);
      if (bundle.epoch?.txHash) verified++;
      else pending++;
    }
    expect(verified > 0, "No anchored proof could be checked on-chain");
    evidence.push(`${verified} anchored proofs verified against ${config.anchorAddress}`);
    if (pending) evidence.push(`${pending} records are waiting for the next anchor`);
    evidence.push(`Record chain intact: ${record.integrity.intact}`);
    expect(record.integrity.intact, "Record chain is not intact");
  });

  let mcp: Client | null = null;
  let mcpAnswer: any = null;

  await test(6, "MCP check_before_hire answers with a root found on-chain", async (evidence) => {
    mcp = new Client({ name: "histor-acceptance", version: "1.0.0" });
    await mcp.connect(new StreamableHTTPClientTransport(new URL(`${api}/mcp/histor`)));
    const result = await mcp.callTool({
      name: "check_before_hire",
      arguments: { machine: config.machineId },
    });
    expect(!result.isError, "check_before_hire returned an error");
    mcpAnswer = result.structuredContent;
    expect(mcpAnswer.root, "The answer has no anchored root");
    const onchain = await rootProvider.getEpochRoot(mcpAnswer.epoch);
    expect(onchain?.root === mcpAnswer.root.toLowerCase(), "MCP root differs from the contract");
    evidence.push(`Automated MCP client: epoch ${mcpAnswer.epoch}, root ${mcpAnswer.root}`);
    evidence.push(
      `Still manual: ask "Can I hire this machine?" from Claude Code or Cursor on camera`,
    );
    return "MANUAL";
  });

  await test(7, "No write action exists over MCP", async (evidence) => {
    expect(mcp, "MCP connection failed in test 6");
    const names = (await mcp.listTools()).tools.map((t) => t.name).sort();
    expect(
      names.join(",") === "check_before_hire,get_machine_record,get_proof",
      `Unexpected tools: ${names.join(", ")}`,
    );
    let refused = false;
    try {
      const attempt = await mcp.callTool({
        name: "freeze_machine",
        arguments: { machine: config.machineId },
      });
      refused = Boolean(attempt.isError);
    } catch {
      refused = true;
    }
    expect(refused, "A freeze call was not refused");
    evidence.push(`Tools: ${names.join(", ")}; freeze_machine refused`);
  });

  await test(8, "Website background check matches the API", async (evidence) => {
    const { status, body } = await getJson(`/v1/histor/${config.machineId}/check-before-hire`);
    expect(status === 200, `check-before-hire HTTP ${status}`);
    expect(mcpAnswer, "No MCP answer to compare with");
    for (const name of Object.keys(FACT_TYPES)) {
      expect(
        JSON.stringify(body.data.enforced[name]) === JSON.stringify(mcpAnswer.enforced[name]),
        `REST and MCP differ for ${name} (rerun if a record arrived in between)`,
      );
    }
    evidence.push("REST (used by the website) and MCP return the same figures");
    evidence.push("Still manual: run the Background check on /anamnesis and compare on camera");
    return "MANUAL";
  });

  await (mcp as Client | null)?.close();
  return results.sort((a, b) => a.id - b.id);
}

export function renderHistorReport(params: {
  results: TestResult[];
  rehearsal: boolean;
  generatedAt: Date;
  apiBaseUrl: string;
  chainId: number;
  machineId: string;
  witnessAddress: string;
}): string {
  const { results } = params;
  const count = (status: TestStatus) => results.filter((r) => r.status === status).length;
  const warning = params.rehearsal
    ? "\n> **REHEARSAL ON A LOCAL CHAIN. This is not mainnet evidence and must not be presented as such.**\n"
    : "";
  return `# HEPH v1.7 "Histor" — ${params.rehearsal ? "Local Rehearsal" : "Acceptance Test"} Report
${warning}
- **Generated:** ${params.generatedAt.toISOString()}
- **API:** ${params.apiBaseUrl}
- **Chain ID:** ${params.chainId}
- **Machine:** \`${params.machineId}\`
- **Witness address:** \`${params.witnessAddress}\`
- **Result:** ${count("PASS")} PASS · ${count("FAIL")} FAIL · ${count("MANUAL")} MANUAL (needs a human) · ${count("SKIPPED")} SKIPPED

\`MANUAL\` means the automated part succeeded but the brief also requires a human demonstration.
It is not a PASS.

| # | Test | Result |
|---|---|---|
${results.map((r) => `| ${r.id} | ${r.title} | ${r.status} |`).join("\n")}

## Evidence

${results.map((r) => `### ${r.id}. ${r.title} — ${r.status}\n\n${r.evidence.map((e) => `- ${e}`).join("\n")}`).join("\n\n")}

## Open items

- Manual steps for tests 6 and 8, and the 2–3 minute single-take video.
- Known limitations: see \`docs/plans/17-histor-v17.md\`.
- Test execution order was 1, 4, 2, 3, 5, 6, 7, 8 (test 4 discovers the next sequence number).
`;
}
