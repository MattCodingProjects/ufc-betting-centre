"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import CalibrationChart from "@/components/CalibrationChart";
import PageTitle from "@/components/PageTitle";
import SectionRule from "@/components/SectionRule";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";
import { Skeleton } from "@/components/ui/Skeleton";
import type { AccuracyDetail, AccuracyGroup, Baseline } from "@/lib/accuracy";
import { formatEventDate } from "@/lib/dates";

const fmt3 = (x: number | null) => (x === null ? "N/A" : x.toFixed(3));
const pctOr = (x: number | null) => (x === null ? "N/A" : `${x}%`);
const pct = (x: number) => `${Math.round(x * 100)}%`;

const TH = "font-mono text-label-sm text-ufc-gray-2 font-normal text-left py-2 pr-3 align-bottom";
const TH_NUM = "font-mono text-label-sm text-ufc-gray-2 font-normal text-right py-2 pl-3 align-bottom";
const TD = "py-2 pr-3 text-white align-top";
const TD_NUM = "py-2 pl-3 text-right text-white tabular-nums align-top whitespace-nowrap";
const ROW = "border-t border-ufc-border-soft";

function hitClass(accuracy: number | null) {
  if (accuracy === null) return "text-ufc-gray-2";
  if (accuracy >= 60) return "text-ufc-teal";
  if (accuracy >= 45) return "text-ufc-gold";
  return "text-ufc-red";
}

function StatTile({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="bg-ufc-darker p-4 border-t-2 sm:border-t-0 sm:border-l-2 border-ufc-border-soft first:border-0">
      <div className="font-mono text-label-sm text-ufc-gray-2">{label}</div>
      <div className="font-display text-display-md text-white mt-2">{value}</div>
      <div className="font-mono text-label-sm text-ufc-gray-1 mt-2">{note}</div>
    </div>
  );
}

function GroupTable({ caption, groups }: { caption: string; groups: AccuracyGroup[] }) {
  return (
    <div role="region" aria-label={caption} tabIndex={0} className="overflow-x-auto">
      <table className="w-full font-mono text-mono-data">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col" className={TH}>
              GROUP
            </th>
            <th scope="col" className={TH_NUM}>
              W-L
            </th>
            <th scope="col" className={TH_NUM}>
              HIT
            </th>
            <th scope="col" className={TH_NUM}>
              BRIER
            </th>
          </tr>
        </thead>
        <tbody>
          {groups.map((g) => (
            <tr key={g.key} className={ROW}>
              <th scope="row" className={`${TD} font-normal text-left`}>
                {g.label}
              </th>
              <td className={TD_NUM}>
                {g.correct}-{g.n - g.correct}
              </td>
              <td className={`${TD_NUM} ${hitClass(g.accuracy)}`}>{pctOr(g.accuracy)}</td>
              <td className={TD_NUM}>{fmt3(g.brier)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function BaselineRow({ name, note, b }: { name: string; note: string; b: Baseline }) {
  return (
    <tr className={ROW}>
      <th scope="row" className={`${TD} font-normal text-left`}>
        {name}
        <div className="text-label-sm text-ufc-gray-2 mt-1">{note}</div>
      </th>
      <td className={TD_NUM}>{b.n}</td>
      <td className={`${TD_NUM} ${hitClass(b.accuracy)}`}>{pctOr(b.accuracy)}</td>
      <td className={TD_NUM}>{fmt3(b.brier)}</td>
      <td className={`${TD_NUM} text-ufc-gray-1`}>
        {b.n ? `${b.aiCorrect}/${b.n} · ${fmt3(b.aiBrier)}` : "N/A"}
      </td>
    </tr>
  );
}

function Report({ d }: { d: AccuracyDetail }) {
  const coinBetter = d.brier !== null && d.brier < d.baselines.coinflipBrier;
  return (
    <>
      <div className="border-2 border-white bg-ufc-dark grid grid-cols-1 lg:grid-cols-[1.2fr_2fr]">
        <div className="p-6 border-b-2 lg:border-b-0 lg:border-r-2 border-ufc-border-soft">
          <div className="font-mono text-label-sm text-ufc-gold">PICKED THE WINNER</div>
          <div
            className={`font-display text-[96px] leading-[0.85] tracking-tighter mt-1 ${hitClass(d.accuracy)}`}
          >
            {d.accuracy}
            <span className="text-[48px]">%</span>
          </div>
          <div className="font-mono text-label-sm text-ufc-gray-1 mt-2">
            {d.correct} OF {d.total} DECIDED FIGHTS
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3">
          <StatTile
            label="BRIER SCORE"
            value={fmt3(d.brier)}
            note={`COIN FLIP 0.250 · ${coinBetter ? "BEATS IT" : "DOES NOT BEAT IT"}`}
          />
          <StatTile label="LOG LOSS" value={fmt3(d.logLoss)} note="COIN FLIP 0.693 · LOWER IS BETTER" />
          <StatTile
            label="WINNER + METHOD"
            value={d.method.n ? `${d.method.correct}/${d.method.n}` : "N/A"}
            note={d.method.n ? `${pct(d.method.correct / d.method.n)} OF PICKS NAMING A METHOD` : "NO METHOD PICKS"}
          />
        </div>
      </div>
      <p className="font-mono text-label-sm text-ufc-gray-2 mt-3">
        ONE AI PICK PER FIGHT (HIGHEST CONFIDENCE). DRAWS AND NO CONTESTS EXCLUDED. {d.total} FIGHTS IS A SMALL
        SAMPLE: TREAT EVERY NUMBER HERE AS A ROUGH READ.
      </p>

      <SectionRule title="CALIBRATION" meta={`CONFIDENCE vs RESULT · ${d.total} PICKS`} color="gold" />
      <div className="grid grid-cols-1 lg:grid-cols-[3fr_2fr] gap-6 items-start">
        <div>
          <div className="border-2 border-ufc-border bg-ufc-dark p-4">
            <CalibrationChart buckets={d.calibration} />
          </div>
          <p className="font-mono text-label-sm text-ufc-gray-2 mt-3">
            WHEN THE AI SAYS 70%, IT SHOULD WIN ABOUT 70% OF THE TIME. POINTS BELOW THE DIAGONAL MEAN
            OVERCONFIDENT.
          </p>
        </div>
        <div role="region" aria-label="Calibration buckets" tabIndex={0} className="overflow-x-auto">
          <table className="w-full font-mono text-mono-data">
            <caption className="sr-only">Calibration buckets (table view of the chart)</caption>
            <thead>
              <tr>
                <th scope="col" className={TH}>
                  CONFIDENCE
                </th>
                <th scope="col" className={TH_NUM}>
                  PICKS
                </th>
                <th scope="col" className={TH_NUM}>
                  AVG CONF
                </th>
                <th scope="col" className={TH_NUM}>
                  WON
                </th>
              </tr>
            </thead>
            <tbody>
              {d.calibration.map((b) => (
                <tr key={b.lo} className={ROW}>
                  <th scope="row" className={`${TD} font-normal text-left tabular-nums`}>
                    {pct(b.lo)} TO {pct(b.hi)}
                  </th>
                  <td className={TD_NUM}>{b.n}</td>
                  <td className={TD_NUM}>{b.predicted_avg === null ? "N/A" : pct(b.predicted_avg)}</td>
                  <td className={TD_NUM}>{b.hit_rate === null ? "N/A" : pct(b.hit_rate)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <SectionRule title="BASELINES" meta="SAME FIGHTS AS THE AI · LOWER BRIER IS BETTER" color="gray" />
      <div role="region" aria-label="Baselines" tabIndex={0} className="overflow-x-auto">
        <table className="w-full font-mono text-mono-data">
          <caption className="sr-only">AI compared with simple baselines on the same fights</caption>
          <thead>
            <tr>
              <th scope="col" className={TH}>
                FORECASTER
              </th>
              <th scope="col" className={TH_NUM}>
                N
              </th>
              <th scope="col" className={TH_NUM}>
                HIT
              </th>
              <th scope="col" className={TH_NUM}>
                BRIER
              </th>
              <th scope="col" className={TH_NUM}>
                AI SAME
              </th>
            </tr>
          </thead>
          <tbody>
            <tr className={`${ROW} bg-ufc-darker`}>
              <th scope="row" className={`${TD} font-normal text-left text-ufc-gold`}>
                AI MODEL
                <div className="text-label-sm text-ufc-gray-2 mt-1">HIGHEST CONFIDENCE PICK</div>
              </th>
              <td className={TD_NUM}>{d.total}</td>
              <td className={`${TD_NUM} ${hitClass(d.accuracy)}`}>{pctOr(d.accuracy)}</td>
              <td className={TD_NUM}>{fmt3(d.brier)}</td>
              <td className={`${TD_NUM} text-ufc-gray-1`}>N/A</td>
            </tr>
            <BaselineRow
              name="MARKET FAVOURITE"
              note="CLOSING MONEYLINE, VIG REMOVED"
              b={d.baselines.marketFavourite}
            />
            <BaselineRow name="CRITIC CONSENSUS" note="MAJORITY PICK, SPLITS SKIPPED" b={d.baselines.criticConsensus} />
            <tr className={ROW}>
              <th scope="row" className={`${TD} font-normal text-left`}>
                COIN FLIP
                <div className="text-label-sm text-ufc-gray-2 mt-1">ALWAYS 50%</div>
              </th>
              <td className={TD_NUM}>{d.total}</td>
              <td className={TD_NUM}>50%</td>
              <td className={TD_NUM}>{d.baselines.coinflipBrier.toFixed(3)}</td>
              <td className={`${TD_NUM} text-ufc-gray-1`}>N/A</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="font-mono text-label-sm text-ufc-gray-2 mt-3">
        AI SAME: THE AI&apos;S W/N AND BRIER ON EXACTLY THE FIGHTS THAT BASELINE COVERS.
      </p>

      <SectionRule title="BY EVENT" meta={`${d.byEvent.length} EVENTS`} color="gray" />
      <div role="region" aria-label="Accuracy by event" tabIndex={0} className="overflow-x-auto">
        <table className="w-full font-mono text-mono-data">
          <caption className="sr-only">AI accuracy per event, most recent first</caption>
          <thead>
            <tr>
              <th scope="col" className={TH}>
                EVENT
              </th>
              <th scope="col" className={TH_NUM}>
                W-L
              </th>
              <th scope="col" className={TH_NUM}>
                HIT
              </th>
              <th scope="col" className={TH_NUM}>
                BRIER
              </th>
            </tr>
          </thead>
          <tbody>
            {d.byEvent.map((e) => (
              <tr key={e.eventId} className={ROW}>
                <th scope="row" className={`${TD} font-normal text-left`}>
                  <Link
                    href={`/events/${e.eventId}`}
                    className="text-white underline decoration-ufc-border underline-offset-4 hover:decoration-white"
                  >
                    {e.label.toUpperCase()}
                  </Link>
                  <div className="text-label-sm text-ufc-gray-2 mt-1">{formatEventDate(e.date, { year: true })}</div>
                </th>
                <td className={TD_NUM}>
                  {e.correct}-{e.n - e.correct}
                </td>
                <td className={`${TD_NUM} ${hitClass(e.accuracy)}`}>{pctOr(e.accuracy)}</td>
                <td className={TD_NUM}>{fmt3(e.brier)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 lg:gap-8">
        <div>
          <SectionRule title="BY CARD POSITION" color="gray" />
          <GroupTable caption="AI accuracy by card position" groups={d.byCardPosition} />
        </div>
        <div>
          <SectionRule title="BY WEIGHT CLASS" color="gray" />
          <GroupTable caption="AI accuracy by weight class" groups={d.byWeightClass} />
        </div>
      </div>
    </>
  );
}

export default function AccuracyPage() {
  const [data, setData] = useState<AccuracyDetail | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const ctrl = new AbortController();
    async function load() {
      try {
        const res = await fetch("/api/accuracy?detail=1", { signal: ctrl.signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        setData(await res.json());
        setError(false);
      } catch (err) {
        if (!ctrl.signal.aborted) {
          console.warn("accuracy load failed", err);
          setError(true);
        }
      }
    }
    load();
    return () => ctrl.abort();
  }, [attempt]);

  const retry = useCallback(() => {
    setError(false);
    setAttempt((n) => n + 1);
  }, []);

  return (
    <div>
      <PageTitle title="Accuracy" />
      <nav aria-label="Breadcrumb" className="font-mono text-label-sm text-ufc-gray-2 mb-4">
        <Link href="/" className="hover:text-white">
          HOME
        </Link>
        <span aria-hidden="true"> / </span>
        <span className="text-white">ACCURACY</span>
      </nav>
      <div className="font-mono text-label-md text-ufc-gold">MODEL REPORT CARD</div>
      <h1 className="font-display text-display-lg text-white mt-1 mb-6">AI ACCURACY</h1>

      {error ? (
        <ErrorState
          title="Couldn't load accuracy"
          body="The accuracy API returned an error. Check the dev server log."
          retry={retry}
        />
      ) : !data ? (
        <Skeleton kind="card" count={3} />
      ) : data.total === 0 ? (
        <EmptyState
          label="NO RESULTS YET"
          title="Nothing to grade"
          body="Accuracy appears once an analysed event has results."
        />
      ) : (
        <Report d={data} />
      )}
    </div>
  );
}
