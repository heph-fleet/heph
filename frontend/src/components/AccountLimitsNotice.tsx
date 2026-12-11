/** Shown instead of the policy form for a machine whose account holds its own limits. */
export function AccountLimitsNotice({
  perPayment,
  daily,
  accountUrl,
}: {
  perPayment: bigint | null;
  daily: bigint;
  accountUrl: string;
}) {
  const usdg = (units: bigint) =>
    (Number(units) / 1_000_000).toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 6,
    });
  return (
    <div data-testid="account-limits">
      <p style={{ color: "var(--mut)", fontSize: 12, lineHeight: 1.5, margin: "0 0 16px" }}>
        This machine&apos;s account enforces its own limits. They are changed on the account by its
        owner, not here: a registry policy update would not change what the machine can pay.
      </p>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))",
          gap: 12,
          marginBottom: 14,
          background: "var(--bg-card)",
          padding: "12px 14px",
          border: "1px solid var(--ln)",
        }}
      >
        {[
          ...(perPayment === null ? [] : [["PER PAYMENT", perPayment]]),
          ["PER DAY (UTC)", daily],
        ].map(([label, value]) => (
          <div key={String(label)}>
            <span className="cap" style={{ fontSize: 10 }}>
              {String(label)}
            </span>
            <b style={{ fontSize: 18, display: "block", marginTop: 2 }}>${usdg(value as bigint)}</b>
          </div>
        ))}
      </div>
      <a
        href={accountUrl}
        target="_blank"
        rel="noopener noreferrer"
        style={{ color: "var(--hot)", fontSize: 12, textDecoration: "underline" }}
      >
        View the account on the explorer ↗
      </a>
    </div>
  );
}
