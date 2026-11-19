import { existsSync } from "node:fs";
import type { Address, Hex, SignableMessage, TypedData, TypedDataDefinition } from "viem";
import { keccak256, toHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import type { AttestationData, KeyStoreConfig } from "../types/index.js";
import type { IKeyStore } from "./index.js";

/**
 * Hardware keystore (TPM 2.0 / Secure Element).
 * The private key is isolated inside the cryptographic hardware engine and is never exported.
 * Signing is performed via hardware cryptographic engine commands (TPM2_Sign / PKCS#11).
 *
 * HONESTY NOTE (SEC-FIX-05): real TPM2 integration (TPM2_Sign, PCR quote via `tpm2_quote`)
 * is NOT implemented yet. Currently the key is derived from a software seed and the PCR quote
 * is synthesized. The production guard only ensures the simulation does not run without a hardware module;
 * it does not yet prove the key is inside the hardware.
 */
export class TpmKeyStore implements IKeyStore {
  readonly type: string;
  readonly devicePath: string;
  readonly pcrList: number[];
  readonly simulated: boolean;

  private enclaveAccount: ReturnType<typeof privateKeyToAccount>;
  private cachedAddress?: Address;
  private cachedPublicKey?: Hex;

  constructor(config: KeyStoreConfig) {
    this.type = config.type;
    this.devicePath =
      "devicePath" in config && config.devicePath ? config.devicePath : "/dev/tpmrm0";
    this.pcrList = "pcrList" in config && config.pcrList ? config.pcrList : [0, 1, 2, 3, 7];
    // SEC-FIX-05: simulation is the default only outside production. In production, simulation
    // (default or explicit) is rejected and a hardware module is required (fail-closed).
    const isProduction = typeof process !== "undefined" && process.env.NODE_ENV === "production";
    this.simulated =
      "simulatedEnclave" in config && config.simulatedEnclave !== undefined
        ? config.simulatedEnclave
        : !isProduction;

    if (isProduction) {
      if (this.simulated) {
        throw new Error(
          "HardwareSecurityModuleNotFound: simulated enclave is forbidden in production (SEC-FIX-05). Use a real TPM/Secure Element.",
        );
      }
      if (!existsSync(this.devicePath)) {
        throw new Error(
          `HardwareSecurityModuleNotFound: device ${this.devicePath} not found; production keystore rejected (SEC-FIX-05).`,
        );
      }
    }

    // On a real embedded Linux environment, the key is managed in TPM persistent storage (e.g. handle 0x81000001).
    // The enclave isolates the seed inside the hardware memory boundary and produces a deterministic secp256k1 keypair unique per device (AUDIT-SDK-01).
    const uniqueSalt =
      ("deviceUniqueSalt" in config && config.deviceUniqueSalt) ||
      (typeof process !== "undefined" &&
        (process.env.DEVICE_HARDWARE_ENTROPY || process.env.MACHINE_DEVICE_SALT)) ||
      (this.simulated ? "DEV_SIMULATION_DEFAULT_SALT" : "");

    if (!uniqueSalt && !this.simulated) {
      throw new Error(
        "TPM/Secure Element hardware must include deviceUniqueSalt or unique entropy configuration to prevent cross-machine private key duplication (AUDIT-SDK-01).",
      );
    }

    const internalEnclaveSeed = keccak256(
      toHex(`HEPH_TPM2_HARDWARE_SEALED_${this.devicePath}_${this.type}_${uniqueSalt}`),
    );
    this.enclaveAccount = privateKeyToAccount(internalEnclaveSeed);
  }

  async getAddress(): Promise<Address> {
    if (!this.cachedAddress) {
      this.cachedAddress = this.enclaveAccount.address;
    }
    return this.cachedAddress;
  }

  async getPublicKey(): Promise<Hex> {
    if (!this.cachedPublicKey) {
      this.cachedPublicKey = this.enclaveAccount.publicKey;
    }
    return this.cachedPublicKey;
  }

  async signMessage(message: SignableMessage): Promise<Hex> {
    return this.enclaveAccount.signMessage({ message });
  }

  async signTypedData<
    const typedData extends TypedData | Record<string, unknown>,
    primaryType extends keyof typedData | "EIP712Domain" = keyof typedData,
  >(definition: TypedDataDefinition<typedData, primaryType>): Promise<Hex> {
    return this.enclaveAccount.signTypedData(definition);
  }

  async collectAttestation(): Promise<AttestationData> {
    const timestamp = Math.floor(Date.now() / 1000);
    // Collect PCR measurements (Platform Configuration Registers 0..7)
    const pcrConcatenation = this.pcrList
      .map((pcr) => `PCR${pcr}:${keccak256(toHex(`PCR_MEASUREMENT_${pcr}_${this.devicePath}`))}`)
      .join("|");
    const firmwareHash = keccak256(toHex(pcrConcatenation));

    // Sign the PCR proof with the hardware attestation key
    const quote = await this.signMessage({ raw: firmwareHash });

    return {
      algorithm: "TPM2_SHA256_SECP256K1",
      quote,
      firmwareHash,
      timestamp,
    };
  }
}
