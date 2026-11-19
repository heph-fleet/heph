import type { Address, Hash, PublicClient } from "viem";
import { machineRegistryAbi } from "@heph/shared/contracts";

const ZERO_BYTES32 = "0x0000000000000000000000000000000000000000000000000000000000000000";

/**
 * The account is already registered by another operator (SEC-FIX-01).
 * Do not fund (paymaster credit deposit, USDG transfer) this account: the registered operator is the one who
 * is authorized to withdraw its paymaster credit.
 */
export class AccountClaimedError extends Error {
  readonly account: Address;
  readonly expectedOperator: Address;
  readonly actualOperator: Address;

  constructor(account: Address, expectedOperator: Address, actualOperator: Address) {
    super(
      `Account ${account} is already registered by operator ${actualOperator}, not ${expectedOperator}. ` +
        `Do not fund this account; create a new account with a fresh random salt.`,
    );
    this.name = "AccountClaimedError";
    this.account = account;
    this.expectedOperator = expectedOperator;
    this.actualOperator = actualOperator;
  }
}

export type RegistrationStatus =
  { status: "unregistered" } | { status: "registered"; machineId: Hash; operator: Address };

/**
 * Verifies the operator's ownership of a Machine Account in `MachineRegistry`.
 *
 * - `unregistered`: nobody has registered this account yet.
 * - `registered`: registered by `expectedOperator` (safe to proceed).
 * - throws `AccountClaimedError`: registered by another operator.
 *
 * Call before any step that moves funds into the account (paymaster credit deposit, etc.).
 */
export async function verifyAccountOperator(params: {
  publicClient: Pick<PublicClient, "readContract">;
  registryAddress: Address;
  account: Address;
  expectedOperator: Address;
}): Promise<RegistrationStatus> {
  const { publicClient, registryAddress, account, expectedOperator } = params;

  const machineId = (await publicClient.readContract({
    address: registryAddress,
    abi: machineRegistryAbi,
    functionName: "machineIdOf",
    args: [account],
  })) as Hash;

  if (!machineId || machineId.toLowerCase() === ZERO_BYTES32) {
    return { status: "unregistered" };
  }

  const machine = (await publicClient.readContract({
    address: registryAddress,
    abi: machineRegistryAbi,
    functionName: "getMachine",
    args: [machineId],
  })) as { operator: Address };

  if (machine.operator.toLowerCase() !== expectedOperator.toLowerCase()) {
    throw new AccountClaimedError(account, expectedOperator, machine.operator);
  }

  return { status: "registered", machineId, operator: machine.operator };
}
