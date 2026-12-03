"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import BankrollChart from "@/components/BankrollChart";
import LegGradeButtons, { type HandGrade } from "@/components/LegGradeButtons";
import PageTitle from "@/components/PageTitle";
import SectionRule from "@/components/SectionRule";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";
import LiveStatus, { NO_ANNOUNCEMENT, announce } from "@/components/ui/LiveStatus";
import { Skeleton } from "@/components/ui/Skeleton";
import { useBankroll } from "@/lib/useBankroll";
import { formatMoney, formatOdds, formatSignedMoney, type OddsFormat } from "@/lib/odds";
import type { BetLegView, BetStatus, BetView, BetsResponse, BetsSummary } from "@/lib/bets";
import { legChipStatus, legClvVoid, type ChipStatus } from "@/lib/ledgerView";

const FILTERS: { key: BetStatus | "all"; label: string }[] = [
  { key: "all", label: "ALL" },
  { key: "open", label: "OPEN" },
  { key: "won", label: "WON" },
  { key: "lost", label: "LOST" },
  { key: "void", label: "VOID" },
];

const CHIP: Record<ChipStatus, { label: string; cls: string }> = {
  open: { label: "OPEN", cls: "border-white text-white" },
  won: { label: "WON", cls: "border-ufc-green text-ufc-green" },
  lost: { label: "LOST", cls: "border-ufc-red text-ufc-red" },
  void: { label: "VOID", cls: "border-ufc-gray-1 text-ufc-gray-1" },
  manual: { label: "GRADE IT", cls: "border-ufc-gold text-ufc-gold" },
  hand: { label: "SETTLED BY HAND", cls: "border-ufc-gray-1 text-ufc-gray-1" },
};

const BTN =
  "border border-ufc-border text-ufc-gray-1 font-mono text-label-sm px-3 py-1.5 transition-colors duration-fast ease-mech hover:text-white hover:border-white disabled:opacity-50";

function signedPct(x: number | null, digits = 1): string {
  if (x === null || !Number.isFinite(x)) return "N/A";
  const v = Number((x * 100).toFixed(digits));
  return `${v > 0 ? "+" : ""}${v}%`;
}

/** Teal for gains, red for losses, white for zero (as shown: money to cents, rates to 0.1%). */
function tone(x: number | null, unit = 0.001): string {
  if (x === null || Math.abs(x) < unit / 2) return "text-white";
  return x > 0 ? "text-ufc-teal" : "text-ufc-red";
}

function when(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d
    .toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })
    .toUpperCase();
}

function Chip({ status }: { status: ChipStatus }) {
  const c = CHIP[status];
  return (
    <span
      className={`inline-block border font-mono text-label-sm font-bold px-2 py-[2px] whitespace-nowrap ${c.cls}`}
      data-testid="status-chip"
    >
      {c.label}
    </span>
  );
}

function Tile({ label, value, note, valueClass = "text-white" }: { label: string; value: string; note: string; valueClass?: string }) {
  return (
    <div className="bg-ufc-darker p-4 min-w-0">
      <dt className="font-mono text-label-sm text-ufc-gray-2">{label}</dt>
      <dd className={`font-display text-display-md mt-2 break-words ${valueClass}`}>{value}</dd>
      <dd className="font-mono text-label-sm text-ufc-gray-1 mt-2">{note}</dd>
    </div>
  );
}

function Tiles({ s }: { s: BetsSummary }) {
  const graded = s.won + s.lost;
  return (
    <dl
      className="border-2 border-white bg-ufc-border-soft grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-[2px]"
      data-testid="ledger-tiles"
    >
      <Tile label="BETS" value={String(s.bets)} note={`${s.open} OPEN · ${s.void} VOID`} />
      <Tile label="STAKED" value={formatMoney(s.staked)} note={`${formatMoney(s.openStake)} ON OPEN BETS`} />
      <Tile
        label="PROFIT"
        value={formatSignedMoney(s.profit)}
        note="SETTLED BETS"
        valueClass={tone(s.profit, 0.01)}
      />
      <Tile label="ROI" value={signedPct(s.roi)} note="PROFIT / STAKE WON+LOST" valueClass={tone(s.roi)} />
      <Tile
        label="WIN RATE"
        value={s.winRate === null ? "N/A" : `${Math.round(s.winRate * 100)}%`}
        note={graded ? `${s.won}-${s.lost} W-L` : "NO GRADED BETS"}
      />
      <Tile
        label="AVG CLV"
        value={signedPct(s.avgClv)}
        note={s.clvBets ? `${s.clvBets} BET${s.clvBets === 1 ? "" : "S"} AT THE CLOSE` : "NO CLOSING PRICES YET"}
        valueClass={tone(s.avgClv)}
      />
    </dl>
  );
}

function CurveTable({ start, data }: { start: number; data: BetsResponse["curve"] }) {
  return (
    <details className="mt-3 font-mono text-label-sm text-ufc-gray-2">
      <summary className="cursor-pointer hover:text-white w-fit">TABLE VIEW</summary>
      <div className="overflow-x-auto mt-2">
        <table className="w-full font-mono text-mono-data">
          <caption className="sr-only">Bankroll after each settled bet</caption>
          <thead>
            <tr>
              <th scope="col" className="text-label-sm text-ufc-gray-2 font-normal text-left py-1 pr-3">
                BET
              </th>
              <th scope="col" className="text-label-sm text-ufc-gray-2 font-normal text-left py-1 pr-3">
                SETTLED
              </th>
              <th scope="col" className="text-label-sm text-ufc-gray-2 font-normal text-right py-1 pl-3">
                P/L
              </th>
              <th scope="col" className="text-label-sm text-ufc-gray-2 font-normal text-right py-1 pl-3">
                BANKROLL
              </th>
            </tr>
          </thead>
          <tbody>
            {data.map((p, i) => (
              <tr key={p.betId} className="border-t border-ufc-border-soft">
                <th scope="row" className="py-1 pr-3 text-white font-normal text-left tabular-nums">
                  {i + 1}
                </th>
                <td className="py-1 pr-3 text-white">
                  {when(p.settledAt)} · {p.status.toUpperCase()}
                </td>
                <td className={`py-1 pl-3 text-right tabular-nums ${tone(p.profit, 0.01)}`}>{formatSignedMoney(p.profit)}</td>
                <td className="py-1 pl-3 text-right tabular-nums text-white">{formatMoney(start + p.cumulative)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function LegRow({
  leg,
  bet,
  fmt,
  canGrade,
  onGrade,
  busy,
}: {
  leg: BetLegView;
  bet: BetView;
  fmt: (d: number) => string;
  canGrade: boolean;
  onGrade: (status: HandGrade) => void;
  busy: boolean;
}) {
  const href = leg.eventId !== null ? `/events/${leg.eventId}/fights/${leg.fightId}` : null;
  const chip = legChipStatus(leg, bet);
  const showChip = bet.kind === "parlay" || chip === "manual" || chip === "hand";
  const clvVoid = legClvVoid(leg, bet);
  return (
    <li
      className="border-t border-ufc-border-soft pt-2 mt-2 first:border-0 first:pt-0 first:mt-0 min-w-0"
      data-testid="bet-leg"
      data-leg-status={chip}
    >
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        {showChip && <Chip status={chip} />}
        <span className="font-display text-display-sm text-white leading-none break-words min-w-0">
          {leg.label.toUpperCase()}
        </span>
      </div>
      <div className="font-mono text-label-sm text-ufc-gray-2 mt-1 break-words">
        {href && leg.matchup ? (
          <Link href={href} className="underline decoration-ufc-border underline-offset-4 hover:text-white">
            {leg.matchup.toUpperCase()}
          </Link>
        ) : (
          (leg.matchup ?? "FIGHT REMOVED").toUpperCase()
        )}
        {leg.eventName ? ` · ${leg.eventName.toUpperCase()}` : ""}
      </div>
      <div className="font-mono text-label-sm text-ufc-gray-1 mt-1 tabular-nums">
        TAKEN {fmt(leg.odds)}
        {" · "}
        {leg.closingOdds !== null ? (
          <>
            {leg.closingFinal ? "CLOSE" : "LATEST"} {fmt(leg.closingOdds)}
            {" · CLV "}
            {clvVoid ? (
              <span className="text-ufc-gray-2" data-testid="leg-clv">
                N/A (VOID)
              </span>
            ) : (
              <span className={tone(leg.clv)} data-testid="leg-clv">
                {signedPct(leg.clv)}
              </span>
            )}
          </>
        ) : (
          "NO CLOSING PRICE"
        )}
      </div>
      {canGrade && leg.status === "manual" && <LegGradeButtons label={leg.label} busy={busy} onGrade={onGrade} />}
    </li>
  );
}

/** Which control of a bet card takes focus after its buttons swap. */
type CardFocus = "keep" | "delete" | "reopen" | "settle";

function BetCard({
  bet,
  format,
  onAction,
}: {
  bet: BetView;
  format: OddsFormat;
  onAction: (id: number, req: RequestInit, done: string) => Promise<string | null>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const cardRef = useRef<HTMLLIElement>(null);
  // Set before an action that replaces the focused button; applied once the
  // card has re-rendered with the new buttons.
  const pendingFocus = useRef<CardFocus | null>(null);
  const fmt = (d: number) => formatOdds(d, format);
  const title = bet.legs.map((l) => l.label).join(" + ");

  useEffect(() => {
    const target = pendingFocus.current;
    if (!target) return;
    const el = cardRef.current?.querySelector<HTMLElement>(`[data-focus="${target}"]`);
    if (el) {
      pendingFocus.current = null;
      el.focus();
    }
  }, [bet.status, confirmDelete, busy]);

  const run = async (req: RequestInit, done: string, focusAfter: CardFocus | null) => {
    pendingFocus.current = focusAfter;
    setBusy(true);
    setError(null);
    const err = await onAction(bet.id, req, done);
    setBusy(false);
    if (err) {
      setError(err.toUpperCase());
      pendingFocus.current = null;
    }
  };
  const patch = (body: object, done: string, focusAfter: CardFocus | null) =>
    run({ method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }, done, focusAfter);

  const potential = bet.stake * bet.legs.filter((l) => l.status !== "void").reduce((p, l) => p * l.odds, 1);

  return (
    <li
      ref={cardRef}
      className="border border-ufc-border bg-ufc-dark p-4 min-w-0"
      data-testid="bet"
      data-status={bet.status}
      data-bet-id={bet.id}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Chip status={bet.status} />
        <span className="font-mono text-label-sm text-ufc-gold">
          {bet.kind === "parlay" ? `PARLAY · ${bet.legs.length} LEGS` : "SINGLE"}
        </span>
        <span className="font-mono text-label-sm text-ufc-gray-2">
          PLACED {when(bet.placedAt)}
          {bet.book ? ` · ${bet.book.toUpperCase()}` : ""}
          {bet.modelProbability !== null ? ` · MODEL ${Math.round(bet.modelProbability * 100)}%` : ""}
        </span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-x-6 gap-y-3 mt-3">
        <ul aria-label={`Legs of bet ${bet.id}`} className="min-w-0">
          {bet.legs.map((leg) => (
            <LegRow
              key={leg.id}
              leg={leg}
              bet={bet}
              fmt={fmt}
              canGrade={bet.status === "open"}
              busy={busy}
              onGrade={(status) => patch({ legs: [{ id: leg.id, status }] }, `Leg marked ${status}.`, null)}
            />
          ))}
        </ul>

        <dl className="grid grid-cols-3 gap-x-3 gap-y-2 font-mono content-start">
          <div className="min-w-0">
            <dt className="text-label-sm text-ufc-gray-2">STAKE</dt>
            <dd className="text-mono-data tabular-nums text-white mt-1">{formatMoney(bet.stake)}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-label-sm text-ufc-gray-2">PRICE</dt>
            <dd className="text-mono-data tabular-nums text-white mt-1">{fmt(bet.odds)}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-label-sm text-ufc-gray-2">{bet.status === "open" ? "TO RETURN" : "RETURNED"}</dt>
            <dd className="text-mono-data tabular-nums text-white mt-1">
              {formatMoney(bet.payout ?? Math.round(potential * 100) / 100)}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-label-sm text-ufc-gray-2">P/L</dt>
            <dd className={`text-mono-data tabular-nums mt-1 ${tone(bet.profit, 0.01)}`}>
              {bet.profit === null ? "-" : formatSignedMoney(bet.profit)}
            </dd>
          </div>
          <div className="min-w-0 col-span-2">
            <dt className="text-label-sm text-ufc-gray-2">
              CLV{bet.status !== "void" && bet.clv !== null && !bet.clvFinal ? " · LIVE" : ""}
            </dt>
            {bet.status === "void" ? (
              <dd className="text-mono-data tabular-nums mt-1 text-ufc-gray-2" data-testid="bet-clv">
                N/A<span className="font-mono text-label-sm"> · VOID</span>
              </dd>
            ) : (
              <dd className={`text-mono-data tabular-nums mt-1 ${tone(bet.clv)}`} data-testid="bet-clv">
                {signedPct(bet.clv)}
              </dd>
            )}
          </div>
        </dl>
      </div>

      {bet.note && <p className="font-body text-body-sm text-ufc-gray-1 mt-3 break-words">{bet.note}</p>}

      <div className="flex flex-wrap items-center gap-2 mt-4 border-t border-ufc-border-soft pt-3">
        {confirmDelete ? (
          <>
            <span className="font-mono text-label-sm text-ufc-red">DELETE THIS BET?</span>
            <button
              type="button"
              disabled={busy}
              onClick={() => run({ method: "DELETE" }, "Bet deleted.", null)}
              className={`${BTN} border-ufc-red text-ufc-red hover:border-ufc-red`}
            >
              YES, DELETE<span className="sr-only"> bet {title}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                pendingFocus.current = "delete";
                setConfirmDelete(false);
              }}
              data-focus="keep"
              className={BTN}
            >
              KEEP
            </button>
          </>
        ) : (
          <>
            {bet.status === "open" ? (
              <>
                <span className="font-mono text-label-sm text-ufc-gray-2">SETTLE:</span>
                {(["won", "lost", "void"] as const).map((s, i) => (
                  <button
                    key={s}
                    type="button"
                    disabled={busy}
                    onClick={() => patch({ status: s }, `Bet settled as ${s}.`, "reopen")}
                    data-focus={i === 0 ? "settle" : undefined}
                    className={BTN}
                  >
                    {s.toUpperCase()}
                    <span className="sr-only"> bet {title}</span>
                  </button>
                ))}
              </>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() => patch({ status: "open" }, "Bet reopened.", "settle")}
                data-focus="reopen"
                className={BTN}
              >
                REOPEN<span className="sr-only"> bet {title}</span>
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                pendingFocus.current = "keep";
                setConfirmDelete(true);
              }}
              data-focus="delete"
              className={`${BTN} ml-auto`}
            >
              DELETE<span className="sr-only"> bet {title}</span>
            </button>
          </>
        )}
      </div>
      {error && (
        <p role="alert" className="font-mono text-label-sm text-ufc-red mt-2">
          {error}
        </p>
      )}
    </li>
  );
}

export default function LedgerPage() {
  const { settings } = useBankroll();
  const [data, setData] = useState<BetsResponse | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [filter, setFilter] = useState<BetStatus | "all">("all");
  const [announcement, setAnnouncement] = useState(NO_ANNOUNCEMENT);
  const listRef = useRef<HTMLElement>(null);
  // Set by a successful action; once the reload renders, focus that fell to
  // the page (the bet was deleted or left the filter) moves to the list.
  const refocusList = useRef(false);

  useEffect(() => {
    const ctrl = new AbortController();
    async function load() {
      try {
        const res = await fetch("/api/bets?limit=200", { signal: ctrl.signal, cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        setData(await res.json());
        setError(false);
      } catch (err) {
        if (!ctrl.signal.aborted) {
          console.warn("ledger load failed", err);
          setError(true);
        }
      }
    }
    load();
    return () => ctrl.abort();
  }, [attempt]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);

  useEffect(() => {
    if (!refocusList.current) return;
    refocusList.current = false;
    const active = document.activeElement;
    if (!active || active === document.body) listRef.current?.focus();
  }, [data]);

  const onAction = useCallback(
    async (id: number, req: RequestInit, done: string): Promise<string | null> => {
      try {
        const res = await fetch(`/api/bets/${id}`, req);
        if (!res.ok) {
          const json = (await res.json().catch(() => null)) as { error?: string } | null;
          return json?.error ?? `Request failed (${res.status})`;
        }
        refocusList.current = true;
        setAnnouncement((prev) => announce(prev, done));
        reload();
        return null;
      } catch {
        return "Request failed: network error";
      }
    },
    [reload]
  );

  const bets = data ? (filter === "all" ? data.bets : data.bets.filter((b) => b.status === filter)) : [];
  const count = (key: BetStatus | "all") =>
    data ? (key === "all" ? data.summary.bets : data.summary[key]) : 0;

  return (
    <div>
      <PageTitle title="Bet ledger" />
      <LiveStatus announcement={announcement} testId="ledger-status" />
      <nav aria-label="Breadcrumb" className="font-mono text-label-sm text-ufc-gray-2 mb-4">
        <Link href="/" className="hover:text-white">
          HOME
        </Link>
        <span aria-hidden="true"> / </span>
        <span className="text-white">LEDGER</span>
      </nav>
      <div className="font-mono text-label-md text-ufc-gold">[ TRACKER ]</div>
      <h1 className="font-display text-display-lg text-white mt-1 mb-6">BET LEDGER</h1>

      {error ? (
        <ErrorState title="Couldn't load the ledger" body="The bets API returned an error." retry={reload} />
      ) : !data ? (
        <Skeleton kind="card" count={3} />
      ) : data.summary.bets === 0 ? (
        <EmptyState
          label="NO BETS YET"
          title="The ledger is empty"
          body="Log a bet with LOG BET on a fight page or the parlay builder. Bets settle themselves when results come in."
          cta={
            <div className="flex flex-wrap justify-center gap-3 font-mono text-label-sm">
              <Link href="/" className="border border-white text-white px-4 py-2 hover:bg-white hover:text-ufc-black">
                UPCOMING FIGHTS
              </Link>
              <Link
                href="/parlay"
                className="border border-ufc-border text-ufc-gray-1 px-4 py-2 hover:text-white hover:border-white"
              >
                PARLAY BUILDER
              </Link>
            </div>
          }
        />
      ) : (
        <>
          <Tiles s={data.summary} />
          <p className="font-mono text-label-sm text-ufc-gray-2 mt-3">
            CLV = PRICE TAKEN / CLOSING PRICE - 1, THE CLOSE BEING THE LAST PRICE BEFORE THE CARD STARTS (22:00 UTC).
            POSITIVE CLV MEANS YOU BEAT THE CLOSING LINE. NOT FINANCIAL ADVICE.
          </p>

          <SectionRule
            title="BANKROLL"
            meta={`START ${formatMoney(settings.bankroll)} + SETTLED P/L · ${data.curve.length} BETS`}
            color="gold"
          />
          <div className="border-2 border-ufc-border bg-ufc-dark p-4">
            <BankrollChart start={settings.bankroll} points={data.curve} />
          </div>
          <p className="font-mono text-label-sm text-ufc-gray-2 mt-3">
            STARTS FROM YOUR BANKROLL SETTING. OPEN BETS ARE NOT COUNTED UNTIL THEY SETTLE.
          </p>
          {data.curve.length > 0 && <CurveTable start={settings.bankroll} data={data.curve} />}

          <SectionRule title="BETS" meta={`${data.total} LOGGED · NEWEST FIRST`} color="gray" />
          <div role="group" aria-label="Filter bets by status" className="flex flex-wrap gap-2 mb-4">
            {FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                aria-pressed={filter === f.key}
                onClick={() => setFilter(f.key)}
                className={`border font-mono text-label-sm px-3 py-1.5 transition-colors duration-fast ease-mech ${
                  filter === f.key
                    ? "border-white bg-white text-ufc-black"
                    : "border-ufc-border text-ufc-gray-1 hover:text-white hover:border-white"
                }`}
              >
                {f.label} {count(f.key)}
              </button>
            ))}
          </div>
          {bets.length === 0 ? (
            <p
              ref={(el) => {
                listRef.current = el;
              }}
              tabIndex={-1}
              className="border border-ufc-border bg-ufc-dark p-6 text-center font-mono text-label-md text-ufc-gray-2"
            >
              NO {filter.toUpperCase()} BETS.
            </p>
          ) : (
            <ul
              ref={(el) => {
                listRef.current = el;
              }}
              tabIndex={-1}
              className="space-y-3"
              aria-label="Bets"
            >
              {bets.map((b) => (
                <BetCard key={b.id} bet={b} format={settings.oddsFormat} onAction={onAction} />
              ))}
            </ul>
          )}
          {data.total > data.bets.length && (
            <p className="font-mono text-label-sm text-ufc-gray-2 mt-3">
              SHOWING THE NEWEST {data.bets.length} OF {data.total} BETS.
            </p>
          )}
        </>
      )}
    </div>
  );
}
