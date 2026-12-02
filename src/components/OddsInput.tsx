"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import { formatOdds, parseOddsInput } from "@/lib/odds";

interface Props {
  /** Visible label, e.g. "ENTER LINE". */
  label: string;
  /** What the price is for, used in the accessible name, e.g. "Isidor Halvorsen". */
  subject: string;
  /**
   * Saves a decimal price. Resolves to an error message to show, or null on
   * success (the field is cleared).
   */
  onSubmit: (decimal: number) => Promise<string | null>;
  autoFocus?: boolean;
}

/**
 * Compact price entry: accepts +150, -200, 150 or 2.50, previews the price
 * in both formats and refuses anything outside 1.01 to 1001.
 */
export default function OddsInput({ label, subject, onSubmit, autoFocus = false }: Props) {
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);

  const parsed = parseOddsInput(text);
  const localError = text.trim() !== "" && !parsed ? "USE +150, -200 OR 2.50 (1.01 TO 1001)" : null;
  const error = serverError ?? (touched ? localError : null);
  const hint = parsed ? `= ${formatOdds(parsed.decimal, "american")} / ${parsed.decimal.toFixed(2)}` : null;

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setTouched(true);
    setServerError(null);
    if (!parsed) {
      if (text.trim() === "") setServerError("ENTER A PRICE");
      // Submitted from SAVE: put focus back on the field the error is about.
      inputRef.current?.focus();
      return;
    }
    setBusy(true);
    try {
      const message = await onSubmit(parsed.decimal);
      if (message) {
        setServerError(message.toUpperCase());
        inputRef.current?.focus();
      } else {
        setText("");
        setTouched(false);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="min-w-0">
      <label htmlFor={`${id}-odds`} className="block font-mono text-label-sm text-ufc-gray-2 mb-1">
        {label}
        <span className="sr-only"> for {subject}</span>
      </label>
      <div className="flex min-w-0 gap-2">
        <input
          ref={inputRef}
          id={`${id}-odds`}
          type="text"
          inputMode="text"
          autoComplete="off"
          spellCheck={false}
          autoFocus={autoFocus}
          value={text}
          placeholder="+150 / 2.50"
          onChange={(e) => {
            setText(e.target.value);
            setServerError(null);
          }}
          onBlur={() => setTouched(true)}
          aria-invalid={error ? true : undefined}
          aria-describedby={`${id}-msg`}
          className="min-w-0 w-full flex-1 bg-ufc-darker border border-ufc-gray-1 text-white font-mono text-body-sm px-3 py-2 placeholder:text-ufc-gray-2 focus:border-ufc-gold aria-[invalid=true]:border-ufc-red"
        />
        <button
          type="submit"
          disabled={busy}
          className="shrink-0 border border-ufc-gold text-ufc-gold font-mono text-label-sm px-3 py-2 transition-colors duration-fast ease-mech hover:bg-ufc-gold hover:text-ufc-black disabled:opacity-50"
        >
          {busy ? "SAVING" : "SAVE"}
          <span className="sr-only"> price for {subject}</span>
        </button>
      </div>
      {/* Keyed so an error mounts a fresh role=alert node, which screen
          readers announce reliably (a role added to a live node often is not). */}
      {error ? (
        <p key="error" id={`${id}-msg`} role="alert" className="font-mono text-label-sm mt-1 min-h-[14px] text-ufc-red">
          {error}
        </p>
      ) : (
        <p key="hint" id={`${id}-msg`} className="font-mono text-label-sm mt-1 min-h-[14px] text-ufc-gray-2">
          {hint ?? ""}
        </p>
      )}
    </form>
  );
}
