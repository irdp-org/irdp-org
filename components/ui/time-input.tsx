"use client";

import * as React from "react";
import { Input } from "./input";

// Native <input type="time"> renders AM/PM on devices whose OS/browser
// locale defaults to 12-hour — not something fixable via HTML attributes.
// This is a plain digit-driven text input that always displays/emits 24h
// "HH:mm", so every platform looks the same.

type Props = Omit<React.ComponentProps<"input">, "type" | "value" | "defaultValue" | "onChange"> & {
  value?: string;
  defaultValue?: string;
  onChange?: (e: React.ChangeEvent<HTMLInputElement>) => void;
  ref?: React.Ref<HTMLInputElement>;
};

function toDigits(v: string | undefined): string {
  return (v ?? "").replace(/\D/g, "").slice(0, 4);
}

function display(digits: string): string {
  if (digits.length <= 2) return digits;
  // "830" reads as 8:30 while typing, not "83:0".
  if (digits.length === 3 && Number(digits.slice(0, 2)) > 23) return `${digits[0]}:${digits.slice(1)}`;
  return `${digits.slice(0, 2)}:${digits.slice(2, 4)}`;
}

/** Turn whatever digits were typed into HH:mm the way a person means it.
 * The old version padded on the right, so "9" became "90" → 23:00 and "830"
 * became "83"+"0" → 23:00 — a booking typed as 8:30 silently saved at 23:00.
 *   "9"    → 09:00      "18"  → 18:00      "83" → 08:30 (not a valid hour)
 *   "830"  → 08:30      "130" → 13:00      "1330"→ 13:30 */
export function normalizeTimeDigits(digits: string): string {
  const d = digits.replace(/\D/g, "").slice(0, 4);
  let hh = 0;
  let mm = 0;
  if (d.length === 1) {
    hh = Number(d);
  } else if (d.length === 2) {
    const n = Number(d);
    if (n <= 23) hh = n;
    else {
      hh = Number(d[0]);
      mm = Number(d[1]) * 10;
    }
  } else if (d.length === 3) {
    // Match what the field shows while typing: "130" shows "13:0" → 13:00,
    // "830" shows "8:30" → 08:30.
    if (Number(d.slice(0, 2)) <= 23) {
      hh = Number(d.slice(0, 2));
      mm = Number(d[2]) * 10;
    } else {
      hh = Number(d[0]);
      mm = Number(d.slice(1));
    }
  } else if (d.length === 4) {
    hh = Number(d.slice(0, 2));
    mm = Number(d.slice(2));
  }
  hh = Math.min(23, hh);
  mm = Math.min(59, mm);
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

const normalize = normalizeTimeDigits;

export function TimeInput({ value, defaultValue, onChange, onBlur, ref, ...props }: Props) {
  const isControlled = value !== undefined;
  const [digits, setDigits] = React.useState(() => toDigits(value ?? defaultValue));
  const [lastValue, setLastValue] = React.useState(value);

  // Sync from a controlled `value` prop change during render (not an effect)
  // so an external reset — e.g. react-hook-form's form.reset() — is reflected
  // immediately instead of one render late.
  if (isControlled && value !== lastValue) {
    setLastValue(value);
    setDigits(toDigits(value));
  }

  function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
    const next = toDigits(e.target.value);
    setDigits(next);
    e.target.value = display(next);
    onChange?.(e);
  }

  function handleBlur(e: React.FocusEvent<HTMLInputElement>) {
    if (digits.length > 0) {
      const normalized = normalize(digits);
      setDigits(normalized.replace(":", ""));
      e.target.value = normalized;
      onChange?.(e as unknown as React.ChangeEvent<HTMLInputElement>);
    }
    onBlur?.(e);
  }

  return (
    <Input
      ref={ref}
      type="text"
      inputMode="numeric"
      placeholder="HH:mm"
      maxLength={5}
      value={display(digits)}
      onChange={handleChange}
      onBlur={handleBlur}
      {...props}
    />
  );
}
