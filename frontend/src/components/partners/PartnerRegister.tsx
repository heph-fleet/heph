"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { usePublicClient, useSendTransaction } from "wagmi";
import {
  erc20Abi,
  encodeFunctionData,
  formatEther,
  formatUnits,
  isAddress,
  parseEther,
  zeroHash,
  type Address,
  type Hash,
  type Hex,
} from "viem";
import { hephAccountAbi, hephAccountFactoryAbi, machineRegistryAbi } from "@heph/shared/contracts";
import { useWallet } from "@/providers/WalletContext";
import { confirmTransaction } from "@/lib/confirm-tx";
import { formatWalletError } from "@/lib/walletErrors";
import {
  PARTNER_CONTRACTS,
  PARTNER_POLICY,
  REGISTRATION_FEE,
  partnerAccountArgs,
} from "@/lib/partner-guide";

const { chainId, registry, factory, usdg, explorer } = PARTNER_CONTRACTS;
const TOP_UP_USDG = 50_000n; // 0.05 USDG
const TOP_UP_ETH = parseEther("0.0001");

interface Progress {
  account: Address;
  deployed: boolean;
  enforced: boolean;
  allowed: boolean;
  approved: boolean;
  machineId: Hash | null;
  operatorUsdg: bigint;
  accountUsdg: bigint;
  keyEth: bigint;
}

interface Step {
  label: string;
  done: boolean;
  to: Address;
  data: Hex;
}

export function PartnerRegister() {
  const { address, toggleWallet, isWrongNetwork, switchToTargetChain } = useWallet();
  const client = usePublicClient({ chainId });
  const { sendTransactionAsync } = useSendTransaction();

  const [machineKey, setMachineKey] = useState("");
  const [progress, setProgress] = useState<Progress | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const key = isAddress(machineKey.trim()) ? (machineKey.trim() as Address) : null;
  const sameAsWallet = Boolean(key && address && key.toLowerCase() === address.toLowerCase());
  const operator = address as Address | undefined;

  /** Everything is read from the chain, so a half-finished registration continues. */
  const refresh = useCallback(async () => {
    if (!client || !operator || !key || sameAsWallet) return setProgress(null);
    try {
      const account = (await client.readContract({
        address: factory,
        abi: hephAccountFactoryAbi,
        functionName: "getAddress",
        args: partnerAccountArgs(operator, key),
      })) as Address;
      const code = await client.getCode({ address: account });
      const deployed = Boolean(code && code !== "0x");
      const token = (functionName: "balanceOf", args: [Address]) =>
        client.readContract({ address: usdg, abi: erc20Abi, functionName, args });
      const [machineId, allowance, operatorUsdg, accountUsdg, keyEth] = await Promise.all([
        client.readContract({
          address: registry,
          abi: machineRegistryAbi,
          functionName: "machineIdOf",
          args: [account],
        }) as Promise<Hash>,
        client.readContract({
          address: usdg,
          abi: erc20Abi,
          functionName: "allowance",
          args: [operator, registry],
        }),
        token("balanceOf", [operator]),
        token("balanceOf", [account]),
        client.getBalance({ address: key }),
      ]);
      const flag = async (functionName: "enforceAllowlist" | "isAllowedTarget") =>
        deployed
          ? ((await client.readContract({
              address: account,
              abi: hephAccountAbi,
              functionName,
              args: functionName === "isAllowedTarget" ? [usdg] : [],
            })) as boolean)
          : false;
      const registered = machineId !== zeroHash;
      setProgress({
        account,
        deployed,
        enforced: await flag("enforceAllowlist"),
        allowed: await flag("isAllowedTarget"),
        approved: registered || allowance >= REGISTRATION_FEE,
        machineId: registered ? machineId : null,
        operatorUsdg,
        accountUsdg,
        keyEth,
      });
    } catch {
      setError("The chain could not be read. Please try again.");
    }
  }, [client, operator, key, sameAsWallet]);

  useEffect(() => {
    setError(null);
    void refresh();
  }, [refresh]);

  const onAccount = (functionName: "setEnforceAllowlist" | "setTargetAllowed") =>
    encodeFunctionData({
      abi: hephAccountAbi,
      functionName,
      args: functionName === "setEnforceAllowlist" ? [true] : [usdg, true],
    });

  const steps: Step[] =
    progress && operator && key
      ? [
          {
            label: "Create the machine account",
            done: progress.deployed,
            to: factory,
            data: encodeFunctionData({
              abi: hephAccountFactoryAbi,
              functionName: "createAccount",
              args: partnerAccountArgs(operator, key),
            }),
          },
          {
            label: "Limit the machine key to allowed contracts",
            done: progress.enforced,
            to: progress.account,
            data: onAccount("setEnforceAllowlist"),
          },
          {
            label: "Allow the machine key to pay in USDG",
            done: progress.allowed,
            to: progress.account,
            data: onAccount("setTargetAllowed"),
          },
          {
            label: `Approve the ${formatUnits(REGISTRATION_FEE, 6)} USDG passport fee`,
            done: progress.approved,
            to: usdg,
            data: encodeFunctionData({
              abi: erc20Abi,
              functionName: "approve",
              args: [registry, REGISTRATION_FEE],
            }),
          },
          {
            label: "Register the machine passport",
            done: Boolean(progress.machineId),
            to: registry,
            data: encodeFunctionData({
              abi: machineRegistryAbi,
              functionName: "registerMachine",
              args: [progress.account, key, zeroHash, PARTNER_POLICY],
            }),
          },
        ]
      : [];
  const next = steps.find((step) => !step.done);
  const notEnoughFee = Boolean(
    progress && !progress.machineId && progress.operatorUsdg < REGISTRATION_FEE,
  );

  async function send(label: string, request: { to: Address; data?: Hex; value?: bigint }) {
    setBusy(label);
    setError(null);
    try {
      const hash = await sendTransactionAsync({ ...request, chainId });
      await confirmTransaction(client, hash);
      await refresh();
    } catch (caught) {
      const problem = formatWalletError(caught);
      setError(problem.isCancelled ? "Cancelled in the wallet." : problem.message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <main className="view on">
      <div className="wrap page" style={{ maxWidth: 760, margin: "0 auto", paddingBottom: 80 }}>
        <span className="cap" style={{ color: "var(--hot)", fontWeight: 700 }}>
          TESTING PARTNER · STEP 2
        </span>
        <h1
          className="mt-2 mb-3"
          style={{ fontFamily: "var(--d)", fontSize: 40, textTransform: "uppercase" }}
        >
          Register your machine
        </h1>
        <p className="text-[var(--mut)] text-sm mb-8">
          Your wallet becomes the operator. The machine signs payments with its own key, which stays
          on your computer. Read the <Link href="/docs/partners">partner guide</Link> first.
        </p>

        <section className="panel p-5 mb-5">
          <h2 className="cap mb-3">1 · Operator wallet</h2>
          {!address ? (
            <button type="button" className="btn" onClick={toggleWallet}>
              Connect wallet
            </button>
          ) : (
            <p className="mono text-xs break-all">{address}</p>
          )}
          {address && isWrongNetwork && (
            <button type="button" className="btn mt-3" onClick={switchToTargetChain}>
              Switch to Robinhood Chain
            </button>
          )}
        </section>

        <section className="panel p-5 mb-5">
          <label className="cap block mb-3" htmlFor="machine-key">
            2 · Machine key address
          </label>
          <input
            id="machine-key"
            className="w-full px-4 py-3 bg-[var(--bg-card)] border border-[var(--ln)] focus:border-[var(--hot)] text-[var(--ink)] font-mono text-xs outline-none"
            value={machineKey}
            onChange={(e) => setMachineKey(e.target.value)}
            placeholder="0x… (printed by: node machine-pay.mjs new-key)"
            spellCheck={false}
          />
          <p className="text-xs text-[var(--dim)] mt-2 font-mono">
            Paste the address only. Never paste a private key into any website.
          </p>
          {machineKey && !key && (
            <p className="text-xs text-red-500 mt-2 font-mono">This is not an address.</p>
          )}
          {sameAsWallet && (
            <p className="text-xs text-red-500 mt-2 font-mono">
              The machine needs its own key, not your wallet.
            </p>
          )}
        </section>

        {progress && (
          <section className="panel p-5 mb-5">
            <h2 className="cap mb-3">3 · Transactions in your wallet</h2>
            <ol className="space-y-2 mb-4">
              {steps.map((step) => (
                <li key={step.label} className="flex gap-3 text-sm font-mono">
                  <span
                    aria-hidden="true"
                    style={{ color: step.done ? "var(--ok)" : "var(--dim)" }}
                  >
                    {step.done ? "✓" : "○"}
                  </span>
                  <span>
                    {step.label}
                    <span className="sr-only">{step.done ? " (done)" : " (to do)"}</span>
                  </span>
                </li>
              ))}
            </ol>
            {notEnoughFee && (
              <p className="text-xs text-red-500 mb-3 font-mono">
                Your wallet holds {formatUnits(progress.operatorUsdg, 6)} USDG. The passport costs{" "}
                {formatUnits(REGISTRATION_FEE, 6)} USDG.
              </p>
            )}
            {next && (
              <button
                type="button"
                className="btn disabled:opacity-50"
                disabled={Boolean(busy) || isWrongNetwork || notEnoughFee}
                onClick={() => send(next.label, next)}
              >
                {busy ? "Waiting for the chain…" : next.label}
              </button>
            )}
            <p className="text-xs text-[var(--dim)] mt-3 font-mono break-all">
              Machine account:{" "}
              <a href={`${explorer}/address/${progress.account}`} target="_blank" rel="noreferrer">
                {progress.account} ↗
              </a>
            </p>
          </section>
        )}

        {error && (
          <p className="text-sm text-red-500 mb-5 font-mono" role="alert">
            {error}
          </p>
        )}

        {progress?.machineId && key && (
          <section className="panel p-5" style={{ borderColor: "var(--hot)" }}>
            <h2 className="cap mb-3" style={{ color: "var(--hot)" }}>
              Registered · your Machine ID
            </h2>
            <p className="mono text-xs break-all mb-3">{progress.machineId}</p>
            <p className="mb-4 text-sm">
              <Link href={`/passport/${progress.machineId}`}>Open the passport →</Link>
            </p>
            <h3 className="cap mb-2">Before the first payment</h3>
            <div className="flex flex-wrap gap-3 mb-2">
              <button
                type="button"
                className="btn ghost disabled:opacity-50"
                disabled={Boolean(busy) || progress.operatorUsdg < TOP_UP_USDG}
                onClick={() =>
                  send("usdg", {
                    to: usdg,
                    data: encodeFunctionData({
                      abi: erc20Abi,
                      functionName: "transfer",
                      args: [progress.account, TOP_UP_USDG],
                    }),
                  })
                }
              >
                Send {formatUnits(TOP_UP_USDG, 6)} USDG to the machine
              </button>
              <button
                type="button"
                className="btn ghost disabled:opacity-50"
                disabled={Boolean(busy)}
                onClick={() => send("eth", { to: key, value: TOP_UP_ETH })}
              >
                Send {formatEther(TOP_UP_ETH)} ETH to the machine key
              </button>
            </div>
            <p className="text-xs text-[var(--dim)] font-mono mb-4">
              Machine holds {formatUnits(progress.accountUsdg, 6)} USDG · machine key holds{" "}
              {formatEther(progress.keyEth)} ETH
            </p>
            <p className="text-sm">
              Then send your Machine ID to the HEPH team for gas credit and follow the{" "}
              <Link href="/docs/partners">partner guide</Link>.
            </p>
          </section>
        )}
      </div>
    </main>
  );
}
