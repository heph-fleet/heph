import type { Metadata } from "next";
import Link from "next/link";
import { ScriptActions } from "@/components/partners/ScriptActions";
import { machinePayScript } from "@/lib/partner-guide";

export const metadata: Metadata = {
  title: "Testing partner guide · HEPH Docs",
  description: "Register a machine, pay from its capped account, freeze it and unfreeze it.",
};

function Code({ children }: { children: string }) {
  return (
    <pre className="mono text-xs bg-[var(--bg-card)] border border-[var(--ln)] p-3 overflow-x-auto my-3">
      <code>{children}</code>
    </pre>
  );
}

function Step({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="panel p-5 mb-5 text-sm">
      <h2 className="cap mb-3" style={{ color: "var(--hot)" }}>
        {title}
      </h2>
      {children}
    </section>
  );
}

export default function PartnerGuidePage() {
  const script = machinePayScript();
  return (
    <main className="view on">
      <div className="wrap page" style={{ maxWidth: 760, margin: "0 auto", paddingBottom: 80 }}>
        <span className="cap" style={{ color: "var(--hot)", fontWeight: 700 }}>
          TESTING PARTNER GUIDE
        </span>
        <h1
          className="mt-2 mb-3"
          style={{ fontFamily: "var(--d)", fontSize: 40, textTransform: "uppercase" }}
        >
          Record the six steps
        </h1>
        <p className="text-[var(--mut)] text-sm mb-8">
          Prepare steps A and B before recording. Everything runs on Robinhood Chain Mainnet and
          uses real funds. Never show a private key, seed phrase or <code>machine.key</code> on
          screen.
        </p>

        <Step title="You need">
          <ul className="list-disc pl-5 space-y-1">
            <li>A browser wallet with a little ETH for gas and at least 2.05 USDG.</li>
            <li>
              <a href="https://nodejs.org" target="_blank" rel="noreferrer">
                Node.js
              </a>{" "}
              18 or newer.
            </li>
          </ul>
        </Step>

        <Step title="A · Create the machine key">
          <p>Download the script into an empty folder, then run:</p>
          <ScriptActions script={script} />
          <Code>{`npm init -y
npm install viem
node machine-pay.mjs new-key`}</Code>
          <p>
            The key is saved in <code>machine.key</code> and stays on your computer. The command
            prints only its address.
          </p>
        </Step>

        <Step title="B · Get ready">
          <p>
            Register on the <Link href="/partners/register">registration page</Link> with that
            address (this is also what step 2 of the recording shows, so you may record it). Send
            the machine 0.05 USDG and the machine key 0.0001 ETH from the same page, then send your
            Machine ID to the HEPH team on{" "}
            <a href="https://x.com/heph_ai" target="_blank" rel="noreferrer">
              X
            </a>{" "}
            for gas credit. Check that nothing is missing:
          </p>
          <Code>{`node machine-pay.mjs status MACHINE_ID`}</Code>
        </Step>

        <Step title="Step 1 · Show your machine">
          <p>Show the machine or simulator running, with your recording code and a clock.</p>
        </Step>

        <Step title="Step 2 · Machine Passport">
          <p>
            Register it on the <Link href="/partners/register">registration page</Link>, or open its
            passport if it was registered while you were recording.
          </p>
        </Step>

        <Step title="Step 3 · The machine pays">
          <p>Any address of yours can receive the payment.</p>
          <Code>{`node machine-pay.mjs pay MACHINE_ID RECIPIENT 0.01`}</Code>
          <p>Keep the transaction hash: this is the payment before the freeze.</p>
        </Step>

        <Step title="Step 4 · Freeze, then try to pay">
          <p>
            Open <Link href="/fleet">Anvil</Link>, sign in with the operator wallet and freeze the
            machine. Keep that transaction hash. Run the same command again:
          </p>
          <Code>{`node machine-pay.mjs pay MACHINE_ID RECIPIENT 0.01`}</Code>
          <p>
            It prints <code>PAYMENT REJECTED … MachineFrozen()</code>. No transaction exists for a
            rejected payment, so the message on screen is the proof.
          </p>
        </Step>

        <Step title="Step 5 · Unfreeze and pay again">
          <p>Unfreeze in Anvil, keep the hash, then pay once more and keep that hash too.</p>
          <Code>{`node machine-pay.mjs pay MACHINE_ID RECIPIENT 0.01`}</Code>
        </Step>

        <Step title="Step 6 · Show the transactions">
          <p>
            Open the freeze, unfreeze and payment transactions on Blockscout, then fill in the form
            on the <Link href="/partners">partners page</Link>.
          </p>
        </Step>
      </div>
    </main>
  );
}
