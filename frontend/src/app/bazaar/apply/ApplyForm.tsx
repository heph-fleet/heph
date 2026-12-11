"use client";

import { useState, type FormEvent } from "react";
import { useCaptcha } from "@/components/partners/useCaptcha";
import { API_BASE_URL } from "@/lib/api";
import { PayModeSelect } from "./PayModeSelect";
import styles from "./apply.module.css";

const FIELDS = [
  { name: "projectName", label: "Project name", max: 80 },
  { name: "website", label: "Website (https://)", max: 200 },
  { name: "xHandle", label: "X handle (optional)", max: 50 },
  { name: "contact", label: "Contact", max: 120 },
  { name: "service", label: "What you sell to robots", max: 600 },
  { name: "price", label: "Price", max: 200 },
  { name: "payAddress", label: "Payment address (0x…)", max: 42 },
] as const;

const CHECKS = [
  { name: "smartAccountTransfer", label: "A smart account can fund it with a USDG transfer" },
  { name: "erc1271", label: "Sign-in supports ERC-1271" },
  { name: "stopKeyApi", label: "An API key can be stopped" },
] as const;

export function ApplyForm() {
  const { ask, prompt } = useCaptcha();
  const [state, setState] = useState<{ busy?: boolean; done?: boolean; error?: string }>({});

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const captchaToken = await ask();
    if (captchaToken === null) return;
    setState({ busy: true });
    const body = {
      ...Object.fromEntries(FIELDS.map((f) => [f.name, data.get(f.name)])),
      ...Object.fromEntries(CHECKS.map((c) => [c.name, data.get(c.name) === "on"])),
      payMode: data.get("payMode"),
      captchaToken,
    };
    try {
      const response = await fetch(`${API_BASE_URL}/v1/bazaar/apply`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const result = await response.json();
      setState(result.ok ? { done: true } : { error: result.error });
    } catch {
      setState({ error: "The request could not be sent. Please try again." });
    }
  }

  if (state.done) {
    return <p className="lead">Sent. The HEPH team reviews every application before listing.</p>;
  }

  return (
    <form onSubmit={submit} className={styles.form}>
      {FIELDS.map((field) => (
        <label key={field.name} className={styles.field}>
          <span className="cap">{field.label}</span>
          <input
            name={field.name}
            maxLength={field.max}
            required={field.name !== "xHandle"}
            className={styles.input}
          />
        </label>
      ))}
      <div className={styles.field}>
        <span className="cap" id="payMode-label">
          How the robot pays
        </span>
        <PayModeSelect name="payMode" labelId="payMode-label" />
      </div>
      {CHECKS.map((check) => (
        <label key={check.name} className={styles.check}>
          <input type="checkbox" name={check.name} />
          <span>{check.label}</span>
        </label>
      ))}
      {state.error ? (
        <p role="alert" style={{ color: "var(--bad)" }}>
          {state.error}
        </p>
      ) : null}
      <button className={`btn ${styles.submit}`} type="submit" disabled={state.busy}>
        {state.busy ? "Sending…" : "Send application"}
      </button>
      {prompt}
    </form>
  );
}
