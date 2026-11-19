"use client";

const RISK_REGISTER = [
  {
    risk: "No DePIN ecosystem on Robinhood Chain yet",
    mitigation: "Start with one pilot partner; bridge fleets already on other chains",
  },
  {
    risk: "Machine key stolen from device",
    mitigation: "Secure element/TPM, capped session keys, operator kill switch",
  },
  {
    risk: "Fake machine data or attestation",
    mitigation: "Hardware attestation for Gold, slashing of operator stake",
  },
  {
    risk: "USDG lacks EIP-3009-style authorization",
    mitigation: "Facilitator uses ERC-4337 UserOp + paymaster",
  },
  {
    risk: "Bug in hook or router",
    mitigation: "Audit, immutable hook, spend caps as second defence",
  },
  {
    risk: "Regulation of automated payments and device identity",
    mitigation: "Legal advice; Indonesian operators check OJK and Bank Indonesia rules",
  },
  {
    risk: "Pons V2 audit not finished as of Sep 2026",
    mitigation: "Check the latest status before launch",
  },
];

export default function LegalPage() {
  return (
    <main id="v-legal" className="view on">
      <div className="wrap page legal">
        <span className="cap">LEGAL TERMS &amp; RISK DISCLOSURE</span>
        <h2>
          Legal &amp; <span className="hot">risk</span>
        </h2>

        <h3 id="terms">1 · Terms of use</h3>
        <p>
          HEPH provides open-source software, smart contracts and a web interface for machine
          identity, spending limits, Uniswap v4 swaps and machine-to-machine payments. HEPH does not
          custody funds: the operator owns the Machine Account, and the machine holds only a capped,
          revocable session key.
        </p>
        <p>
          You are responsible for your devices, keys, fleet configuration and compliance with the
          laws that apply to you. You must not use HEPH for unlawful activity, to evade sanctions,
          or to register false machine identities or attestations.
        </p>
        <p>
          The service and contracts are provided as is, without warranty. To the maximum extent
          allowed by law, HEPH is not liable for indirect or consequential loss, lost profits, or
          loss caused by smart-contract bugs, key theft, third-party services or chain outages. We
          may update these terms; continued use means acceptance.
        </p>

        <h3 id="privacy">2 · Privacy</h3>
        <p>
          Machine Passports, registry entries, spend policies and transactions are public on-chain
          by design and cannot be deleted. Do not register personal data as machine identity or
          metadata.
        </p>
        <p>
          Off-chain, we collect only what you submit (for example the pilot form: operator name,
          machine type, device count, email) and basic technical logs. We use it to run the pilot
          and reply to you, keep it only as long as needed, and do not sell it.
        </p>

        <h3>3 · Token disclaimer</h3>
        <p>
          $HEPH is a utility and trust-bond token: operators stake it to unlock the Gold tier, and
          it can be slashed. It is not an investment product, shares, debt or a promise of profit,
          and its price can fall to zero.
        </p>
        <p>
          Burns, fee splits and staking rules described on this site are design intentions. Staking
          parameters shown in the demo are proposals, not final. The Pons V2 bonding-curve pool is
          third-party infrastructure and its audit status should be checked before any launch
          participation. Nothing here is financial, legal or tax advice. Access may be restricted in
          some jurisdictions.
        </p>

        <h3>4 · Regulatory notice</h3>
        <p>
          Automated machine payments, stablecoin settlement and device identity may fall under
          payment, e-money, AML or data rules. Rules differ by country and change over time.
        </p>
        <p>
          Operators in Indonesia should check requirements from OJK and Bank Indonesia, and tax
          treatment of USDG and token income. Operators elsewhere should confirm the local position
          before running a fleet on HEPH.
        </p>

        <h3>5 · Risk disclosure</h3>
        <p>
          Smart-contract risk: the hook, router, registry and paymaster may contain bugs even after
          audit. Key risk: anyone holding a machine’s private key can impersonate it until the
          operator revokes it. Attestation risk: hardware attestation can be faked or become
          outdated.
        </p>
        <p>
          Chain and stablecoin risk: Robinhood Chain, USDG and bridges can fail, pause or lose peg.
          Market risk: the machine economy on Robinhood Chain is close to zero today, so liquidity
          and counterparties may be thin.
        </p>

        <h3>Risk register</h3>
        <div className="card tbltop" style={{ marginTop: "20px" }}>
          <table className="tbl" id="lg-r" style={{ minWidth: "520px" }}>
            <thead>
              <tr>
                <th>Risk</th>
                <th>Mitigation</th>
              </tr>
            </thead>
            <tbody>
              {RISK_REGISTER.map((r, idx) => (
                <tr key={idx}>
                  <td>{r.risk}</td>
                  <td>{r.mitigation}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </main>
  );
}
