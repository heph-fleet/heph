"use client";

import { useState, type KeyboardEvent } from "react";
import styles from "./apply.module.css";

const OPTIONS = [
  { value: "TOPUP_CONTRACT", label: "Top-up: USDG to your address, credits back" },
  { value: "DIRECT_PER_ITEM", label: "Direct: USDG per purchase" },
] as const;

/** A styled dropdown with the keyboard behaviour of a select. Submits as `name`. */
export function PayModeSelect({ name, labelId }: { name: string; labelId: string }) {
  const [selected, setSelected] = useState(0);
  const [active, setActive] = useState<number | null>(null);
  const open = active !== null;

  const choose = (index: number) => {
    setSelected(index);
    setActive(null);
  };

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (step) {
      event.preventDefault();
      const from = active ?? selected;
      setActive(open ? (from + step + OPTIONS.length) % OPTIONS.length : from);
    } else if (open && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      choose(active);
    } else if (open && event.key === "Escape") {
      event.preventDefault();
      setActive(null);
    }
  }

  return (
    <div className={styles.select}>
      <input type="hidden" name={name} value={OPTIONS[selected].value} />
      <button
        type="button"
        role="combobox"
        className={styles.trigger}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={`${name}-list`}
        aria-labelledby={labelId}
        aria-activedescendant={open ? `${name}-${active}` : undefined}
        onClick={() => setActive(open ? null : selected)}
        onBlur={() => setActive(null)}
        onKeyDown={onKeyDown}
      >
        <span>{OPTIONS[selected].label}</span>
        <span className={styles.chevron} aria-hidden="true" />
      </button>
      {open ? (
        <ul id={`${name}-list`} role="listbox" aria-labelledby={labelId} className={styles.list}>
          {OPTIONS.map((option, index) => (
            <li
              key={option.value}
              id={`${name}-${index}`}
              role="option"
              aria-selected={index === selected}
              data-active={index === active}
              className={styles.option}
              // Keeps focus on the button, so the list does not close before the click.
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActive(index)}
              onClick={() => choose(index)}
            >
              {option.label}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
