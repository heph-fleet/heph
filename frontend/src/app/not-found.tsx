import Link from "next/link";

export default function NotFound() {
  return (
    <main id="v-404" className="view on">
      <div
        className="wrap page"
        style={{ textAlign: "center", paddingTop: "80px", paddingBottom: "80px" }}
      >
        <Link
          href="/"
          aria-label="HEPH home"
          style={{ display: "inline-block", marginBottom: "20px" }}
        >
          <img
            src="/brand/heph-mark.png"
            alt="HEPH Logo"
            width={48}
            height={48}
            className="logo-mark"
            style={{ width: "48px", height: "48px", objectFit: "contain", margin: "0 auto" }}
          />
        </Link>
        <br />
        <span className="cap">ERROR 404</span>
        <h2 style={{ marginTop: "12px" }}>
          Cold <span className="hot">iron.</span>
        </h2>
        <p
          className="lead"
          style={{ marginTop: "12px", maxWidth: "480px", marginLeft: "auto", marginRight: "auto" }}
        >
          Nothing was forged at this address.
        </p>
        <Link className="btn" style={{ marginTop: "24px" }} href="/">
          Back to the forge &rarr;
        </Link>
      </div>
    </main>
  );
}
