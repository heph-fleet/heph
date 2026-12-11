/**
 * Anamnesis candidates for HEPH Bazaar: vendor settings and vendor payments of `HephAccountV3`,
 * read from the account's own logs.
 *
 * Only accounts made by our V3 factory are read, so the events come from the account code we
 * deployed. An account counts for a machine only when the machine's operator is the account's
 * owner, because anyone can register any address.
 */
import { ANAMNESIS_EVENT_TYPE, computeOnchainSourceRef } from "@heph/anamnesis";
import { VENDOR_ADDRESSES } from "@heph/shared/contracts/vendors";
import { ACCOUNT_V3_FIRST_BLOCK } from "@heph/shared/config/account-v3";
import {
  findContractAddress,
  hephAccountFactoryV3Abi,
  hephAccountV3Abi,
  machineRegistryAbi,
} from "@heph/shared/contracts";
import {
  formatUnits,
  getAbiItem,
  hexToString,
  zeroHash,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import type { NormalizedMemoryCandidate } from "./memory-writer";

const accountCreated = getAbiItem({ abi: hephAccountFactoryV3Abi, name: "AccountCreated" });
const vendorUpdated = getAbiItem({ abi: hephAccountV3Abi, name: "VendorUpdated" });
const vendorPaid = getAbiItem({ abi: hephAccountV3Abi, name: "VendorPaid" });

/** The vendor id as text; the raw key when it is not readable text. */
function vendorName(key: Hex): string {
  const text = hexToString(key, { size: 32 }).replace(/\0+$/g, "");
  return /^[a-z0-9][a-z0-9-]*$/.test(text) ? text : key;
}

/** Whether `recipient` is an address we list for that vendor. An owner may name any address. */
function isListed(chainId: number, vendor: string, recipient: string): boolean {
  const listed = VENDOR_ADDRESSES[chainId]?.[vendor] ?? [];
  return listed.some((address) => address.toLowerCase() === recipient.toLowerCase());
}

export async function fetchBazaarMemoryCandidates(params: {
  client: PublicClient;
  chainId: number;
  fromBlock: bigint;
  toBlock: bigint;
}): Promise<NormalizedMemoryCandidate[]> {
  const { client, chainId, fromBlock, toBlock } = params;
  const factory = findContractAddress(chainId, "HephAccountFactoryV3") as Address | undefined;
  const registry = findContractAddress(chainId, "MachineRegistry") as Address | undefined;
  const firstBlock = ACCOUNT_V3_FIRST_BLOCK[chainId];
  if (!factory || !registry || firstBlock === undefined || toBlock < fromBlock) return [];

  const created = await client.getLogs({
    address: factory,
    event: accountCreated,
    fromBlock: BigInt(firstBlock),
    toBlock,
  });
  const accounts = created.map((log) => log.args.account as Address);
  if (accounts.length === 0) return [];

  const logs = await client.getLogs({
    address: accounts,
    events: [vendorUpdated, vendorPaid],
    fromBlock,
    toBlock,
  });

  const machines = new Map<string, Hex | null>();
  async function machineOf(account: Address): Promise<Hex | null> {
    const key = account.toLowerCase();
    const cached = machines.get(key);
    if (cached !== undefined) return cached;
    const machineId = (await client.readContract({
      address: registry!,
      abi: machineRegistryAbi,
      functionName: "machineIdOf",
      args: [account],
    })) as Hex;
    let result: Hex | null = null;
    if (machineId !== zeroHash) {
      const [machine, owner] = await Promise.all([
        client.readContract({
          address: registry!,
          abi: machineRegistryAbi,
          functionName: "getMachine",
          args: [machineId],
        }),
        client.readContract({ address: account, abi: hephAccountV3Abi, functionName: "owner" }),
      ]);
      const operator = (machine as { operator: Address }).operator;
      if (operator.toLowerCase() === (owner as Address).toLowerCase()) {
        result = machineId.toLowerCase() as Hex;
      }
    }
    machines.set(key, result);
    return result;
  }

  const timestamps = new Map<bigint, number>();
  async function timestampOf(blockNumber: bigint): Promise<number> {
    const cached = timestamps.get(blockNumber);
    if (cached !== undefined) return cached;
    const timestamp = Number((await client.getBlock({ blockNumber })).timestamp);
    timestamps.set(blockNumber, timestamp);
    return timestamp;
  }

  /** Whether the vendor was enabled just before this log. Read from logs, not past state. */
  async function wasEnabled(account: Address, vendorId: Hex, block: bigint, index: number) {
    const history = await client.getLogs({
      address: account,
      event: vendorUpdated,
      args: { vendorId },
      fromBlock: BigInt(firstBlock!),
      toBlock: block,
    });
    const before = history.filter(
      (log) => log.blockNumber! < block || (log.blockNumber === block && log.logIndex! < index),
    );
    const last = before.at(-1);
    return Boolean(last && (last.args.perPayment as bigint) > 0n);
  }

  const candidates: NormalizedMemoryCandidate[] = [];
  for (const log of logs) {
    const account = log.address.toLowerCase() as Address;
    const machineId = await machineOf(account);
    if (!machineId) continue;

    const txHash = log.transactionHash as Hex;
    const logIndex = Number(log.logIndex);
    const blockNumber = log.blockNumber as bigint;
    const common = {
      machineId,
      timestamp: await timestampOf(blockNumber),
      sourceRef: computeOnchainSourceRef(chainId, txHash, logIndex),
      txHash,
      logIndex,
      blockNumber: Number(blockNumber),
    };
    const vendorId = log.args.vendorId as Hex;
    const vendor = vendorName(vendorId);

    if (log.eventName === "VendorPaid") {
      const recipient = (log.args.recipient as Address).toLowerCase();
      const amountUsdg = formatUnits(log.args.amount as bigint, 6);
      candidates.push({
        ...common,
        type: ANAMNESIS_EVENT_TYPE.VENDOR_PURCHASE,
        payload: {
          vendorId: vendor,
          account,
          recipient,
          listedAddress: isListed(chainId, vendor, recipient),
          amountUsdg,
          txHash: txHash.toLowerCase(),
        },
        summary: `Machine paid $${amountUsdg} USDG to vendor ${vendor}`,
      });
      continue;
    }

    const perPayment = log.args.perPayment as bigint;
    const daily = log.args.daily as bigint;
    const enabledBefore = await wasEnabled(account, vendorId, blockNumber, logIndex);
    const [type, verb] =
      perPayment === 0n
        ? [ANAMNESIS_EVENT_TYPE.VENDOR_DISABLED, "disabled"]
        : enabledBefore
          ? [ANAMNESIS_EVENT_TYPE.VENDOR_UPDATED, "updated"]
          : [ANAMNESIS_EVENT_TYPE.VENDOR_ENABLED, "enabled"];
    candidates.push({
      ...common,
      type,
      payload: {
        vendorId: vendor,
        account,
        perPaymentUsdg: formatUnits(perPayment, 6),
        dailyUsdg: formatUnits(daily, 6),
        txHash: txHash.toLowerCase(),
      },
      summary: `Vendor ${vendor} ${verb}`,
    });
  }
  return candidates;
}
