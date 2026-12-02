"use client";

import { useCallback, useSyncExternalStore } from "react";
import { DEFAULT_KELLY_FRACTION, DEFAULT_MAX_STAKE_PCT, type OddsFormat } from "./odds";

/**
 * Bankroll settings kept in localStorage under `ufc-bc-bankroll`, shared by
 * every tab. The server render and the first client render use the defaults,
 * so hydration matches; stored values apply right after.
 */

export const BANKROLL_STORAGE_KEY = "ufc-bc-bankroll";

export interface BankrollPrefs {
  /** Currency units (dollars). */
  bankroll: number;
  /** Fraction of full Kelly to stake, e.g. 0.25 for quarter Kelly. */
  kellyFraction: number;
  /** Largest stake as a fraction of bankroll, e.g. 0.05 for 5%. */
  maxStakePct: number;
  oddsFormat: OddsFormat;
}

export const DEFAULT_BANKROLL: BankrollPrefs = Object.freeze({
  bankroll: 1000,
  kellyFraction: DEFAULT_KELLY_FRACTION,
  maxStakePct: DEFAULT_MAX_STAKE_PCT,
  oddsFormat: "american",
}) as BankrollPrefs;

export const BANKROLL_LIMITS = {
  bankroll: { min: 1, max: 10_000_000 },
  kellyFraction: { min: 0.01, max: 1 },
  maxStakePct: { min: 0.001, max: 0.25 },
} as const;

function inRange(v: unknown, { min, max }: { min: number; max: number }): v is number {
  return typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
}

/** Validates stored JSON field by field; anything invalid falls back to the default. */
export function parseBankroll(raw: string | null): BankrollPrefs {
  if (!raw) return DEFAULT_BANKROLL;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return DEFAULT_BANKROLL;
  }
  if (typeof data !== "object" || data === null) return DEFAULT_BANKROLL;
  const d = data as Record<string, unknown>;
  return {
    bankroll: inRange(d.bankroll, BANKROLL_LIMITS.bankroll) ? d.bankroll : DEFAULT_BANKROLL.bankroll,
    kellyFraction: inRange(d.kellyFraction, BANKROLL_LIMITS.kellyFraction)
      ? d.kellyFraction
      : DEFAULT_BANKROLL.kellyFraction,
    maxStakePct: inRange(d.maxStakePct, BANKROLL_LIMITS.maxStakePct)
      ? d.maxStakePct
      : DEFAULT_BANKROLL.maxStakePct,
    oddsFormat: d.oddsFormat === "decimal" || d.oddsFormat === "american" ? d.oddsFormat : DEFAULT_BANKROLL.oddsFormat,
  };
}

const CHANGE_EVENT = "ufc-bc-bankroll-change";

function readRaw(): string | null {
  try {
    return window.localStorage.getItem(BANKROLL_STORAGE_KEY);
  } catch {
    return null;
  }
}

// useSyncExternalStore needs a stable snapshot: re-parse only when the raw
// string changes.
let cachedRaw: string | null | undefined;
let cachedValue: BankrollPrefs = DEFAULT_BANKROLL;

function getSnapshot(): BankrollPrefs {
  const raw = readRaw();
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cachedValue = parseBankroll(raw);
  }
  return cachedValue;
}

function getServerSnapshot(): BankrollPrefs {
  return DEFAULT_BANKROLL;
}

function subscribe(onChange: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === BANKROLL_STORAGE_KEY) onChange();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

export function useBankroll(): {
  settings: BankrollPrefs;
  save: (next: BankrollPrefs) => boolean;
  reset: () => void;
} {
  const settings = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  const save = useCallback((next: BankrollPrefs) => {
    try {
      window.localStorage.setItem(BANKROLL_STORAGE_KEY, JSON.stringify(parseBankroll(JSON.stringify(next))));
    } catch {
      return false;
    }
    window.dispatchEvent(new Event(CHANGE_EVENT));
    return true;
  }, []);

  const reset = useCallback(() => {
    try {
      window.localStorage.removeItem(BANKROLL_STORAGE_KEY);
    } catch {
      // storage unavailable; nothing to clear
    }
    window.dispatchEvent(new Event(CHANGE_EVENT));
  }, []);

  return { settings, save, reset };
}
