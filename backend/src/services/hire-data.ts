/**
 * What the Hire API and the Hire MCP server both read: offers from the registry logs (cached for a
 * short time) and jobs from Anamnesis records. Neither can write: there is nothing here that holds
 * a key or sends a transaction.
 */
import { getActiveChain, getActiveChainId } from "@heph/shared/chains";
import { machineRegistryAbi, findContractAddress } from "@heph/shared/contracts";
import { createPublicClient, http, type Address, type Hex } from "viem";
import {
  buildJobs,
  createPgHireStore,
  JOB_TYPES,
  type HireJob,
  type HireRecordStore,
} from "./hire-jobs";
import {
  buildOffers,
  createChainOfferSource,
  type HireOffer,
  type OfferSource,
} from "./hire-offers";

const CACHE_MS = 15_000;

export const HIRE_NOT_STARTED = "Hire has not started yet.";

export interface HireDataDeps {
  chainId?: number;
  store?: HireRecordStore;
  /** `null` means the contracts are not deployed on this chain. */
  offers?: OfferSource;
  /**
   * Whether a machine is frozen. Without it, offers say `providerFrozen: null` when `offers` is
   * injected, and read `MachineRegistry` when the chain source is the default one.
   */
  frozen?: (machineId: string) => Promise<boolean>;
  now?: () => number;
}

export interface HireData {
  chainId(): number;
  /** False while `HireRegistry` has no address or first block. */
  started(): boolean;
  offers(): Promise<HireOffer[]>;
  jobs(machineId?: string): Promise<HireJob[]>;
}

export function createHireData(deps: HireDataDeps = {}): HireData {
  const chainId = () => deps.chainId ?? getActiveChainId();
  const store = deps.store ?? createPgHireStore();
  const now = deps.now ?? Date.now;

  let offersSource: OfferSource | undefined = deps.offers;
  const source = (): OfferSource => {
    if (offersSource === undefined) {
      const id = chainId();
      offersSource = createChainOfferSource({
        chainId: id,
        client: () =>
          createPublicClient({
            chain: getActiveChain(id),
            transport: http(process.env.RPC_URL, { timeout: 20_000, retryCount: 2 }),
          }),
      });
    }
    return offersSource;
  };

  const frozenOf = (): ((machineId: string) => Promise<boolean>) | null => {
    if (deps.frozen) return deps.frozen;
    if (deps.offers !== undefined) return null;
    const id = chainId();
    const registry = findContractAddress(id, "MachineRegistry") as Address | undefined;
    if (!registry) return null;
    const client = createPublicClient({
      chain: getActiveChain(id),
      transport: http(process.env.RPC_URL, { timeout: 10_000, retryCount: 1 }),
    });
    return (machineId) =>
      client.readContract({
        address: registry,
        abi: machineRegistryAbi,
        functionName: "isFrozen",
        args: [machineId as Hex],
      });
  };

  let cached: { at: number; offers: HireOffer[] } | null = null;

  return {
    chainId,
    started: () => source() !== null,
    async offers() {
      const read = source();
      if (!read) return [];
      if (cached && now() - cached.at < CACHE_MS) return cached.offers;
      const fresh = buildOffers(await read());
      const isFrozen = frozenOf();
      if (isFrozen) {
        // One read per provider; a machine that cannot be read is "unknown", never "not frozen".
        const providers = [...new Set(fresh.map((o) => o.providerMachineId))];
        const state = new Map<string, boolean | null>(
          await Promise.all(
            providers.map(async (id) => {
              try {
                return [id, await isFrozen(id)] as const;
              } catch {
                return [id, null] as const;
              }
            }),
          ),
        );
        for (const offer of fresh) {
          offer.providerFrozen = state.get(offer.providerMachineId) ?? null;
          offer.hireable = offer.active && offer.providerFrozen !== true;
        }
      }
      cached = { at: now(), offers: fresh };
      return fresh;
    },
    async jobs(machineId) {
      return buildJobs(await store.records(JOB_TYPES, machineId));
    },
  };
}
