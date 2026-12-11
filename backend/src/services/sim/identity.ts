/**
 * The public simulator drives a real on-chain machine, but it is not a real device: it is
 * labelled as such and left out of public machine counts and directories.
 * This applies whenever SIM_MACHINE_ID is set, also while the simulator is switched off.
 */
export const SIM_LABEL = "Simulation machine";
export const SIM_ALIAS = "heph-sim-001";

export function getSimMachineId(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const id = env.SIM_MACHINE_ID?.trim().toLowerCase();
  return id && /^0x[0-9a-f]{64}$/.test(id) ? id : null;
}

export function isSimMachine(machineId: string): boolean {
  return machineId.toLowerCase() === getSimMachineId();
}

/**
 * SQL condition that leaves the simulator out. `column` is a column name written in code,
 * never user input; the id is validated hex.
 */
export function excludeSimSql(column: string): string {
  const id = getSimMachineId();
  return id ? `lower(${column}) <> '${id}'` : "true";
}
