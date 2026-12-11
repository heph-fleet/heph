/**
 * Per chain, the block in which `HireRegistry` was deployed. `DeployHire` deploys it before
 * `HireEscrow`, so no Hire event can exist before this block. Empty until the contracts are
 * deployed (`HIR-021`): nothing reads Hire events while a chain has no entry here or no
 * `HireRegistry` and `HireEscrow` address in `@heph/shared/contracts`.
 */
export const HIRE_ESCROW_FIRST_BLOCK: Readonly<Record<number, number>> = {
  // Mainnet: `HireRegistry` deployed in this block (tx 0x548ef4f0…e6e8, 7 Dec 2026).
  4663: 132_177_529,
};
