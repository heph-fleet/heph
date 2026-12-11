import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { type Hex, type Address, keccak256 } from "viem";
import { privateKeyToAccount } from "viem/accounts";

export interface FoundryKeystoreV3 {
  crypto: {
    cipher: string;
    cipherparams: { iv: string };
    ciphertext: string;
    kdf: string;
    kdfparams: {
      dklen: number;
      n: number;
      p: number;
      r: number;
      salt: string;
    };
    mac: string;
  };
  id: string;
  version: number;
}

export function getFoundryKeystoresDir(): string {
  return join(homedir(), ".foundry", "keystores");
}

export function listAvailableKeystores(): string[] {
  const dir = getFoundryKeystoresDir();
  if (!existsSync(dir)) return [];
  try {
    return readdirSync(dir).filter((file) => !file.startsWith("."));
  } catch {
    return [];
  }
}

export function resolveKeystorePath(nameOrPath: string): string {
  if (existsSync(nameOrPath)) return nameOrPath;
  const inDir = join(getFoundryKeystoresDir(), nameOrPath);
  if (existsSync(inDir)) return inDir;
  throw new Error(`Keystore file not found: '${nameOrPath}'`);
}

/**
 * Decrypts a Web3 / Foundry Secret Storage Definition v3 keystore file.
 */
export function decryptFoundryKeystore(
  nameOrPath: string,
  password: string,
): { privateKey: Hex; account: ReturnType<typeof privateKeyToAccount> } {
  const filePath = resolveKeystorePath(nameOrPath);
  const raw = readFileSync(filePath, "utf8");
  const keystore: FoundryKeystoreV3 = JSON.parse(raw);

  if (keystore.version !== 3) {
    throw new Error(`Unsupported keystore version: ${keystore.version}. Expected version 3.`);
  }

  const { cipher, cipherparams, ciphertext, kdf, kdfparams, mac } = keystore.crypto;

  let derivedKey: Buffer;
  const salt = Buffer.from(kdfparams.salt, "hex");

  if (kdf === "scrypt") {
    derivedKey = crypto.scryptSync(password, salt, kdfparams.dklen, {
      N: kdfparams.n,
      r: kdfparams.r,
      p: kdfparams.p,
      maxmem: 64 * 1024 * 1024,
    });
  } else if (kdf === "pbkdf2") {
    derivedKey = crypto.pbkdf2Sync(
      password,
      salt,
      (kdfparams as any).c || 262144,
      kdfparams.dklen,
      "sha256",
    );
  } else {
    throw new Error(`Unsupported KDF: ${kdf}`);
  }

  // Verify MAC
  const ciphertextBuf = Buffer.from(ciphertext, "hex");
  const macKey = derivedKey.subarray(16, 32);
  const calculatedMac = keccak256(Buffer.concat([macKey, ciphertextBuf])).replace("0x", "");

  if (calculatedMac.toLowerCase() !== mac.toLowerCase()) {
    throw new Error("Invalid keystore password. MAC validation failed.");
  }

  // Decrypt ciphertext
  const encKey = derivedKey.subarray(0, 16);
  const iv = Buffer.from(cipherparams.iv, "hex");

  let privateKeyBuf: Buffer;
  if (cipher === "aes-128-ctr") {
    const decipher = crypto.createDecipheriv("aes-128-ctr", encKey, iv);
    privateKeyBuf = Buffer.concat([decipher.update(ciphertextBuf), decipher.final()]);
  } else if (cipher === "aes-128-cbc") {
    const decipher = crypto.createDecipheriv("aes-128-cbc", encKey, iv);
    privateKeyBuf = Buffer.concat([decipher.update(ciphertextBuf), decipher.final()]);
  } else {
    throw new Error(`Unsupported cipher: ${cipher}`);
  }

  const privateKey = `0x${privateKeyBuf.toString("hex")}` as Hex;
  const account = privateKeyToAccount(privateKey);

  return { privateKey, account };
}

/**
 * Masked password reader for Node/Bun terminal.
 * On Windows, leverages native PowerShell Read-Host -AsSecureString so the OS kernel
 * suppresses character echoing and renders '*' natively with ZERO risk of plaintext leak.
 */
export function promptMaskedPassword(rl?: any, query = "Enter Keystore: "): Promise<string> {
  return new Promise((resolve) => {
    try {
      if (process.platform === "win32") {
        const cleanPrompt = query
          .replace(/\x1b\[[0-9;]*[a-zA-Z]/g, "")
          .replace(/'/g, "''")
          .trim();
        const psScript = `
          $p = Read-Host -Prompt '${cleanPrompt}' -AsSecureString
          if ($p) {
            $b = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($p)
            [System.Runtime.InteropServices.Marshal]::PtrToStringAuto($b)
          }
        `;
        const res = spawnSync("powershell", ["-NoProfile", "-Command", psScript], {
          stdio: ["inherit", "pipe", "inherit"],
          encoding: "utf8",
        });
        const pass = (res.stdout || "").trim();
        resolve(pass);
        return;
      }
    } catch {
      // Fallback if powershell unavailable
    }

    if (!rl) {
      resolve("");
      return;
    }
    const oldWrite = rl._writeToOutput;
    rl._writeToOutput = function (stringToWrite: string) {
      if (stringToWrite.includes("\r") || stringToWrite.includes("\n")) {
        process.stdout.write("\n");
      }
    };
    rl.question(query, (password: string) => {
      rl._writeToOutput = oldWrite;
      resolve(password.trim());
    });
  });
}
