"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { BANKROLL_LIMITS, DEFAULT_BANKROLL, type BankrollPrefs } from "@/lib/useBankroll";
import { formatMoney, kellyLabel, type OddsFormat } from "@/lib/odds";

interface Props {
  settings: BankrollPrefs;
  onSave: (next: BankrollPrefs) => boolean;
  onReset: () => void;
  onClose: () => void;
}

const KELLY_OPTIONS = [0.125, 0.25, 0.5, 1];

type Field = "bankroll" | "maxStakePct";

const INPUT =
  "w-full min-w-0 bg-ufc-darker border border-ufc-gray-1 text-white font-mono text-body-sm px-3 py-2 focus:border-ufc-gold aria-[invalid=true]:border-ufc-red";
const LABEL = "block font-mono text-label-sm text-ufc-gray-2 mb-1";

/**
 * Inline editor for bankroll, Kelly fraction, stake cap and odds format.
 * Focus moves to the bankroll field on open; Escape, SAVE, CANCEL and RESET
 * DEFAULTS close it and return focus to the control that opened it.
 */
export default function BankrollSettings({ settings, onSave, onReset, onClose }: Props) {
  const id = useId();
  const openerRef = useRef<HTMLElement | null>(null);
  const [bankroll, setBankroll] = useState(String(settings.bankroll));
  const [kellyFraction, setKellyFraction] = useState(String(settings.kellyFraction));
  const [maxStake, setMaxStake] = useState(String(Number((settings.maxStakePct * 100).toFixed(2))));
  const [oddsFormat, setOddsFormat] = useState<OddsFormat>(settings.oddsFormat);
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [saveError, setSaveError] = useState<string | null>(null);

  // Remember the opener (the EDIT button), then focus the first field. Done
  // here rather than with autoFocus, which would run before the opener is read.
  // Read once: a Strict Mode effect re-run would otherwise see the field.
  useEffect(() => {
    if (!openerRef.current) {
      const active = document.activeElement;
      if (active instanceof HTMLElement && active !== document.body) openerRef.current = active;
    }
    document.getElementById(`${id}-bankroll`)?.focus();
  }, [id]);

  function close() {
    const opener = openerRef.current;
    onClose();
    if (opener?.isConnected) opener.focus();
  }

  const kellyOptions = KELLY_OPTIONS.includes(settings.kellyFraction)
    ? KELLY_OPTIONS
    : [...KELLY_OPTIONS, settings.kellyFraction].sort((a, b) => a - b);

  function validate(): { next: BankrollPrefs | null; errs: Partial<Record<Field, string>> } {
    const errs: Partial<Record<Field, string>> = {};
    const b = Number(bankroll.trim().replace(/[$,]/g, ""));
    const { min: bMin, max: bMax } = BANKROLL_LIMITS.bankroll;
    if (bankroll.trim() === "" || !Number.isFinite(b) || b < bMin || b > bMax) {
      errs.bankroll = `ENTER ${formatMoney(bMin)} TO ${formatMoney(bMax)}`;
    }
    const pct = Number(maxStake.trim().replace(/%$/, ""));
    const { min: pMin, max: pMax } = BANKROLL_LIMITS.maxStakePct;
    if (maxStake.trim() === "" || !Number.isFinite(pct) || pct / 100 < pMin || pct / 100 > pMax) {
      errs.maxStakePct = `ENTER ${pMin * 100}% TO ${pMax * 100}%`;
    }
    const k = Number(kellyFraction);
    if (Object.keys(errs).length > 0) return { next: null, errs };
    return {
      next: {
        bankroll: Math.round(b * 100) / 100,
        kellyFraction: k,
        maxStakePct: Math.round(pct * 1000) / 100000,
        oddsFormat,
      },
      errs,
    };
  }

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const { next, errs } = validate();
    setErrors(errs);
    if (!next) {
      // Fields in DOM order; the first invalid one takes focus so its error is read.
      const first = errs.bankroll ? "bankroll" : "cap";
      document.getElementById(`${id}-${first}`)?.focus();
      return;
    }
    if (onSave(next)) {
      close();
    } else {
      setSaveError("COULD NOT SAVE: BROWSER STORAGE IS UNAVAILABLE");
    }
  }

  function handleReset() {
    onReset();
    close();
  }

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      aria-label="Bankroll settings"
      className="border border-ufc-gold p-4 mb-4"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          close();
        }
      }}
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="min-w-0">
          <label htmlFor={`${id}-bankroll`} className={LABEL}>
            BANKROLL ($)
          </label>
          <input
            id={`${id}-bankroll`}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            value={bankroll}
            onChange={(e) => setBankroll(e.target.value)}
            aria-invalid={errors.bankroll ? true : undefined}
            aria-describedby={errors.bankroll ? `${id}-bankroll-err` : undefined}
            className={INPUT}
          />
          {errors.bankroll && (
            <p id={`${id}-bankroll-err`} role="alert" className="font-mono text-label-sm text-ufc-red mt-1">
              {errors.bankroll}
            </p>
          )}
        </div>

        <div className="min-w-0">
          <label htmlFor={`${id}-kelly`} className={LABEL}>
            KELLY FRACTION
          </label>
          <select
            id={`${id}-kelly`}
            value={kellyFraction}
            onChange={(e) => setKellyFraction(e.target.value)}
            className={INPUT}
          >
            {kellyOptions.map((k) => (
              <option key={k} value={String(k)}>
                {kellyLabel(k)} KELLY{k === DEFAULT_BANKROLL.kellyFraction ? " (DEFAULT)" : ""}
              </option>
            ))}
          </select>
        </div>

        <div className="min-w-0">
          <label htmlFor={`${id}-cap`} className={LABEL}>
            MAX STAKE (% OF BANKROLL)
          </label>
          <input
            id={`${id}-cap`}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            value={maxStake}
            onChange={(e) => setMaxStake(e.target.value)}
            aria-invalid={errors.maxStakePct ? true : undefined}
            aria-describedby={errors.maxStakePct ? `${id}-cap-err` : undefined}
            className={INPUT}
          />
          {errors.maxStakePct && (
            <p id={`${id}-cap-err`} role="alert" className="font-mono text-label-sm text-ufc-red mt-1">
              {errors.maxStakePct}
            </p>
          )}
        </div>

        <div className="min-w-0">
          <label htmlFor={`${id}-format`} className={LABEL}>
            ODDS FORMAT
          </label>
          <select
            id={`${id}-format`}
            value={oddsFormat}
            onChange={(e) => setOddsFormat(e.target.value === "decimal" ? "decimal" : "american")}
            className={INPUT}
          >
            <option value="american">AMERICAN (+150)</option>
            <option value="decimal">DECIMAL (2.50)</option>
          </select>
        </div>
      </div>

      <p className="font-mono text-label-sm text-ufc-gray-2 mt-3">
        STORED IN THIS BROWSER ONLY. DEFAULT {kellyLabel(DEFAULT_BANKROLL.kellyFraction)} KELLY, CAP{" "}
        {DEFAULT_BANKROLL.maxStakePct * 100}%.
      </p>
      {saveError && (
        <p role="alert" className="font-mono text-label-sm text-ufc-red mt-2">
          {saveError}
        </p>
      )}

      <div className="flex flex-wrap gap-2 mt-3">
        <button
          type="submit"
          className="border border-ufc-gold bg-ufc-gold text-ufc-black font-mono text-label-sm px-4 py-2 transition-colors duration-fast ease-mech hover:bg-transparent hover:text-ufc-gold"
        >
          SAVE
        </button>
        <button
          type="button"
          onClick={close}
          className="border border-ufc-border text-ufc-gray-1 font-mono text-label-sm px-4 py-2 transition-colors duration-fast ease-mech hover:text-white hover:border-white"
        >
          CANCEL
        </button>
        <button
          type="button"
          onClick={handleReset}
          className="border border-ufc-border text-ufc-gray-1 font-mono text-label-sm px-4 py-2 transition-colors duration-fast ease-mech hover:text-white hover:border-white"
        >
          RESET DEFAULTS
        </button>
      </div>
    </form>
  );
}
