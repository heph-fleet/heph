import { Hono } from "hono";
import { parseUnits } from "viem";
import { defaultHistorReader, type HistorReader } from "../services/histor-reader";
import {
  createHireData,
  HIRE_NOT_STARTED as NOT_STARTED,
  type HireDataDeps,
} from "../services/hire-data";
import { hireStats } from "../services/hire-jobs";
import { HIRE_PROOF_NOTICE } from "../services/hire-offers";

const isHex32 = (value: string) => /^0x[0-9a-f]{64}$/.test(value);

/** The label that every Hire page and answer carries (brief section 5). */
export const HIRE_LABEL =
  "Escrow held by a HEPH contract. Disputes in this phase are resolved by HEPH's Safe.";

export interface HireRouteDeps extends HireDataDeps {
  /** Reads the Histor record of a provider machine for `GET /offers/:id`. */
  histor?: HistorReader;
}

/**
 * Read-only Hire endpoints. They hold no key and send no transaction: a machine hires by signing
 * an intent itself (`HireEscrow.hireBySignedIntent`), and HEPH never signs for it.
 *
 * Offers come from the logs of `HireRegistry`, jobs from Anamnesis records. Before the contracts
 * are deployed every answer says that Hire has not started; none carries a sample figure.
 */
export function createHireRoute(deps: HireRouteDeps = {}) {
  const data = createHireData(deps);
  const histor = deps.histor ?? defaultHistorReader;
  const route = new Hono();

  route.get("/status", (c) => {
    const started = data.started();
    c.header("Cache-Control", "public, max-age=15");
    return c.json({
      ok: true,
      data: {
        status: started ? "live" : "not_started",
        message: started ? null : NOT_STARTED,
        label: HIRE_LABEL,
      },
    });
  });

  /**
   * Offers that can be hired now. `?all=1` also lists stopped ones; `?jobType=` matches the job
   * type exactly; `?maxPrice=` is the highest price in USDG, for example 0.25.
   */
  route.get("/offers", async (c) => {
    if (!data.started()) {
      return c.json({
        ok: true,
        data: { status: "not_started", message: NOT_STARTED, label: HIRE_LABEL, offers: [] },
      });
    }
    const jobType = c.req.query("jobType");
    const maxPrice = c.req.query("maxPrice");
    if (maxPrice !== undefined && !/^\d+(\.\d{1,6})?$/.test(maxPrice)) {
      return c.json({ ok: false, error: "maxPrice must be a number of USDG, such as 0.25." }, 400);
    }
    if (jobType !== undefined && jobType.length > 64) {
      return c.json({ ok: false, error: "jobType is too long." }, 400);
    }
    try {
      const all = c.req.query("all") === "1";
      const max = maxPrice === undefined ? null : parseUnits(maxPrice, 6);
      const list = (await data.offers())
        .filter((offer) => all || offer.active)
        .filter((offer) => jobType === undefined || offer.jobType === jobType)
        .filter((offer) => max === null || parseUnits(offer.priceUsdg, 6) <= max);
      c.header("Cache-Control", "public, max-age=15");
      return c.json({
        ok: true,
        data: {
          status: "live",
          message: null,
          label: HIRE_LABEL,
          proofNotice: HIRE_PROOF_NOTICE,
          offers: list,
        },
      });
    } catch (error) {
      console.error("[hire] offers unavailable:", (error as Error).message);
      return c.json({ ok: false, error: "Hire offers are unavailable." }, 503);
    }
  });

  /** One offer with a short Histor summary of its provider, the same facts as `check_before_hire`. */
  route.get("/offers/:offerId", async (c) => {
    const offerId = c.req.param("offerId").toLowerCase();
    if (!isHex32(offerId)) return c.json({ ok: false, error: "Not an offer id." }, 400);
    if (!data.started()) return c.json({ ok: false, error: NOT_STARTED }, 404);
    try {
      const offer = (await data.offers()).find((o) => o.offerId === offerId);
      if (!offer) return c.json({ ok: false, error: "No such offer." }, 404);

      // The provider's record can be missing or unreadable; the offer is still shown, and says why.
      let provider: Record<string, unknown> | { status: string; message: string };
      try {
        const found = await histor.read(offer.providerMachineId);
        if (found.status === "ok") {
          const r = found.record;
          provider = {
            status: "ok",
            machineId: r.machineId,
            alias: r.alias,
            label: r.label,
            generatedAt: r.generatedAt,
            integrity: r.integrity,
            records: r.records,
            enforced: r.enforced,
            witnessKey: r.witnessKey,
            attested: r.attested,
            completeness: r.completeness,
            epoch: r.latestAnchor?.epoch ?? null,
            root: r.latestAnchor?.root ?? null,
          };
        } else {
          provider = {
            status: found.status,
            message: "There is no Histor record for this provider yet.",
          };
        }
      } catch (error) {
        console.error("[hire] provider record unavailable:", (error as Error).message);
        provider = { status: "unavailable", message: "The provider's record is unavailable." };
      }
      c.header("Cache-Control", "public, max-age=15");
      return c.json({
        ok: true,
        data: { label: HIRE_LABEL, proofNotice: HIRE_PROOF_NOTICE, offer, provider },
      });
    } catch (error) {
      console.error("[hire] offer unavailable:", (error as Error).message);
      return c.json({ ok: false, error: "Hire offers are unavailable." }, 503);
    }
  });

  route.get("/jobs/:jobId", async (c) => {
    const jobId = c.req.param("jobId").toLowerCase();
    if (!isHex32(jobId)) return c.json({ ok: false, error: "Not a job id." }, 400);
    if (!data.started()) return c.json({ ok: false, error: NOT_STARTED }, 404);
    try {
      const job = (await data.jobs()).find((j) => j.jobId.toLowerCase() === jobId);
      if (!job) return c.json({ ok: false, error: "No such job." }, 404);
      return c.json({
        ok: true,
        data: { ...job, label: HIRE_LABEL, proofNotice: HIRE_PROOF_NOTICE },
      });
    } catch (error) {
      console.error("[hire] job unavailable:", (error as Error).message);
      return c.json({ ok: false, error: "Hire jobs are unavailable." }, 503);
    }
  });

  /** One machine's jobs, as buyer or provider. */
  route.get("/machines/:machineId/jobs", async (c) => {
    const machineId = c.req.param("machineId").toLowerCase();
    if (!isHex32(machineId)) return c.json({ ok: false, error: "Not a machine id." }, 400);
    if (!data.started()) {
      return c.json({
        ok: true,
        data: { status: "not_started", message: NOT_STARTED, label: HIRE_LABEL, jobs: [] },
      });
    }
    try {
      const jobs = await data.jobs(machineId);
      return c.json({ ok: true, data: { status: "live", message: null, label: HIRE_LABEL, jobs } });
    } catch (error) {
      console.error("[hire] machine jobs unavailable:", (error as Error).message);
      return c.json({ ok: false, error: "Hire jobs are unavailable." }, 503);
    }
  });

  route.get("/stats", async (c) => {
    if (!data.started()) {
      return c.json({
        ok: true,
        data: { status: "not_started", message: NOT_STARTED, label: HIRE_LABEL, stats: null },
      });
    }
    try {
      const stats = hireStats(await data.jobs());
      c.header("Cache-Control", "public, max-age=15");
      return c.json({
        ok: true,
        data: { status: "live", message: null, label: HIRE_LABEL, stats },
      });
    } catch (error) {
      console.error("[hire] stats unavailable:", (error as Error).message);
      return c.json({ ok: false, error: "Hire figures are unavailable." }, 503);
    }
  });

  return route;
}

export default createHireRoute();
