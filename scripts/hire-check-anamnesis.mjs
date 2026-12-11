// Read-only H13 check: compares Hire escrow logs with the Anamnesis records of both machines.
// Run from the repo root: bun scripts/hire-check-anamnesis.mjs
import { computeOnchainSourceRef } from "../packages/anamnesis-verifier/src/crypto.ts";
const API = "https://api.hephfleet.tech",
  RPC = "https://rpc.mainnet.chain.robinhood.com";
const ESC = "0xFFbb827A49dEA0B544147Af68165F76266Df9A20";
const M = {
  SIM: "0x7a0917477fcc6b80204f24f012699f0994cb87917e1912df27616af3b91a98ad",
  REF: "0x3d3e122788f9ef4df923b71b39fea1b162bccc9a97386520290883feeaf4bc4e",
};
async function bundles(m) {
  let after = 0,
    out = [];
  for (;;) {
    const r = await (
      await fetch(`${API}/v1/memory/${m}/bundles?afterSeq=${after}&limit=200`)
    ).json();
    const it = r.data.items;
    if (!it.length) break;
    out.push(...it.map((x) => x.record));
    after = it[it.length - 1].record.seq;
    if (it.length < 200) break;
  }
  return out;
}
const rpc = async (method, params) =>
  (
    await (
      await fetch(RPC, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      })
    ).json()
  ).result;
const latest = parseInt(await rpc("eth_blockNumber", []), 16);
let logs = [];
for (let f = 132177543; f <= latest; f += 50000) {
  logs.push(
    ...(await rpc("eth_getLogs", [
      {
        address: ESC,
        fromBlock: "0x" + f.toString(16),
        toBlock: "0x" + Math.min(f + 49999, latest).toString(16),
      },
    ])),
  );
}
const chain = new Map(logs.map((l) => [l.transactionHash + ":" + parseInt(l.logIndex, 16), l]));
const rec = {};
for (const k of Object.keys(M)) {
  const all = await bundles(M[k]);
  rec[k] = { all, job: all.filter((r) => r.type >= 21 && r.type <= 26) };
  // chain linkage
  let ok = true,
    bad = null;
  for (let i = 0; i < all.length; i++) {
    if (all[i].seq !== i + 1) {
      ok = false;
      bad = bad ?? i + 1;
    }
    if (i > 0 && all[i].prevHash !== all[i - 1].recordHash) {
      ok = false;
      bad = bad ?? all[i].seq;
    }
  }
  rec[k].link = { ok, bad, count: all.length };
}
console.log(
  "chain logs from escrow:",
  chain.size,
  "| SIM job recs:",
  rec.SIM.job.length,
  "| REF job recs:",
  rec.REF.job.length,
);
console.log("hash-chain linkage:", JSON.stringify({ SIM: rec.SIM.link, REF: rec.REF.link }));
const key = (r) => r.canonicalPayload.txHash + ":" + r.blockNumber;
// sourceRef grouping
const bySrc = {};
for (const k of ["SIM", "REF"])
  for (const r of rec[k].job) {
    (bySrc[r.sourceRef] ??= []).push({ k, r });
  }
let pairs = 0,
  bad = [],
  recomputeBad = [],
  notOnChain = [];
for (const [s, arr] of Object.entries(bySrc)) {
  const who = arr
    .map((a) => a.k)
    .sort()
    .join("+");
  if (who === "REF+SIM" && arr.length === 2) pairs++;
  else bad.push({ s, who });
  const t = arr[0].r;
  const li = t.canonicalPayload.logIndex ?? t.logIndex;
  // find log by txHash
  const cands = logs.filter((l) => l.transactionHash === t.canonicalPayload.txHash);
  const match = cands.find(
    (l) =>
      computeOnchainSourceRef(4663, l.transactionHash, parseInt(l.logIndex, 16)).toLowerCase() ===
      s.toLowerCase(),
  );
  if (!match) recomputeBad.push({ s, tx: t.canonicalPayload.txHash, typeName: t.typeName });
}
console.log(
  "sourceRef groups:",
  Object.keys(bySrc).length,
  "| pairs REF+SIM:",
  pairs,
  "| unpaired:",
  JSON.stringify(bad),
);
console.log(
  "sourceRef not matching any escrow log recomputed from chain:",
  JSON.stringify(recomputeBad),
);
const used = new Set();
for (const [s] of Object.entries(bySrc)) {
}
// chain logs lacking records
const have = new Set();
for (const l of logs) {
  const s = computeOnchainSourceRef(
    4663,
    l.transactionHash,
    parseInt(l.logIndex, 16),
  ).toLowerCase();
  if (bySrc[s] || Object.keys(bySrc).some((x) => x.toLowerCase() === s))
    have.add(l.transactionHash + ":" + l.logIndex);
}
const missing = logs.filter((l) => !have.has(l.transactionHash + ":" + l.logIndex));
console.log(
  "escrow logs without records:",
  missing.length,
  missing.map((l) => l.topics[0].slice(0, 10) + "@" + parseInt(l.blockNumber, 16)).join(" "),
);
console.log(
  "types SIM",
  JSON.stringify(rec.SIM.job.map((r) => r.type)),
  "REF",
  JSON.stringify(rec.REF.job.map((r) => r.type)),
);
