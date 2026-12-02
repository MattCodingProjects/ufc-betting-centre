"use client";

import { useEffect, useState } from "react";
import PageTitle from "@/components/PageTitle";
import Link from "next/link";
import { useParams } from "next/navigation";
import FighterPhoto from "@/components/FighterPhoto";
import SectionRule from "@/components/SectionRule";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";
import { formatEventDate } from "@/lib/dates";
import { ageFromDob, formatMethod } from "@/lib/fighters";

interface FighterData {
  id: number;
  name: string;
  nickname: string | null;
  record_wins: number;
  record_losses: number;
  record_draws: number;
  height: string | null;
  reach: string | null;
  stance: string | null;
  weight_class: string | null;
  dob: string | null;
  team: string | null;
  sig_strikes_per_min: number | null;
  striking_accuracy: number | null;
  strikes_absorbed_per_min: number | null;
  takedown_avg: number | null;
  takedown_accuracy: number | null;
  takedown_defense: number | null;
  submission_avg: number | null;
  photo_url: string | null;
}

type BoutResult = "W" | "L" | "D" | "NC" | "PENDING";

interface Bout {
  fight_id: number;
  event_id: number;
  event_name: string;
  date: string;
  weight_class: string | null;
  winner_id: number | null;
  opponent_id: number;
  opponent_name: string;
  ai_pick_id: number | null;
  result_method?: string | null;
  result_round?: number | null;
  result_time?: string | null;
  result: BoutResult;
}

interface Streak {
  type: "W" | "L";
  count: number;
}

/** "SUB · R3 4:25", or null when no result details are stored. */
function resultDetail(bout: Bout): string | null {
  const method = formatMethod(bout.result_method);
  const round = bout.result_round
    ? `R${bout.result_round}${bout.result_time ? ` ${bout.result_time}` : ""}`
    : null;
  const parts = [method, round].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}

function StatTile({
  label,
  value,
  suffix = "",
}: {
  label: string;
  value: number | string | null;
  suffix?: string;
}) {
  return (
    <div className="border border-ufc-border-soft bg-ufc-dark p-3">
      <p className="font-mono text-label-sm text-ufc-gray-2 uppercase">{label}</p>
      <p className="font-mono text-mono-data tabular-nums text-white font-bold mt-1">
        {value != null && value !== "" ? `${value}${suffix}` : "N/A"}
      </p>
    </div>
  );
}

function ResultChip({ result, index }: { result: BoutResult | null; index: number }) {
  if (result === "W") {
    return (
      <span className="w-8 h-8 flex items-center justify-center bg-ufc-teal text-ufc-black font-display text-display-sm">
        W<span className="sr-only">in</span>
      </span>
    );
  }
  if (result === "L") {
    return (
      <span className="w-8 h-8 flex items-center justify-center bg-ufc-red-deep text-white font-display text-display-sm">
        L<span className="sr-only">oss</span>
      </span>
    );
  }
  if (result === "D" || result === "NC") {
    return (
      <span className="h-8 min-w-8 px-1 flex items-center justify-center border border-ufc-gold text-ufc-gold font-mono text-label-sm">
        {result}
        <span className="sr-only">{result === "D" ? " draw" : " no contest"}</span>
      </span>
    );
  }
  if (result === "PENDING") {
    return (
      <span className="h-8 px-1 flex items-center justify-center border border-ufc-border font-mono text-label-sm text-ufc-gray-2">
        TBD<span className="sr-only"> result pending</span>
      </span>
    );
  }
  return (
    <span className="w-8 h-8 flex items-center justify-center font-mono text-label-sm text-ufc-gray-2">
      {String(index).padStart(2, "0")}
    </span>
  );
}

function AiMarker({ bout, fighterId, upcoming }: { bout: Bout; fighterId: number; upcoming: boolean }) {
  if (bout.ai_pick_id === null) {
    return <span className="text-ufc-gray-2">AI N/A</span>;
  }
  if (upcoming) {
    return bout.ai_pick_id === fighterId ? (
      <span className="text-ufc-teal">AI PICK</span>
    ) : (
      <span className="text-ufc-gray-1">AI FADE</span>
    );
  }
  if (bout.result === "PENDING") {
    return <span className="text-ufc-gray-2">AI TBD</span>;
  }
  if (bout.result === "D" || bout.result === "NC") {
    return <span className="text-ufc-gray-2">AI VOID</span>;
  }
  const correct = bout.ai_pick_id === bout.winner_id;
  return correct ? (
    <span className="text-ufc-teal">
      AI <span aria-hidden="true">✓</span>
      <span className="sr-only">pick correct</span>
    </span>
  ) : (
    <span className="text-ufc-red">
      AI <span aria-hidden="true">✗</span>
      <span className="sr-only">pick wrong</span>
    </span>
  );
}

function BoutRow({
  bout,
  index,
  fighter,
  upcoming,
}: {
  bout: Bout;
  index: number;
  fighter: FighterData;
  upcoming: boolean;
}) {
  return (
    <div className="border border-ufc-border bg-ufc-dark mb-2 px-4 sm:px-6 py-4 grid grid-cols-[auto_minmax(0,1fr)_auto] sm:grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-x-3 gap-y-2 sm:gap-6 hover:border-ufc-red transition-colors duration-fast ease-mech">
      <div className="row-span-2 sm:row-span-1">
        <ResultChip result={upcoming ? null : bout.result} index={index} />
      </div>
      <div className="min-w-0">
        <div className="font-display text-2xl text-white leading-none tracking-wide break-words">
          <span className="font-mono text-label-sm text-ufc-gray-2 align-middle mr-2">VS</span>
          <Link
            href={`/fighters/${bout.opponent_id}`}
            className="hover:text-ufc-red transition-colors duration-fast ease-mech"
          >
            {bout.opponent_name}
          </Link>
        </div>
        <div className="font-body text-body-sm text-ufc-gray-1 mt-1 break-words">
          <Link
            href={`/events/${bout.event_id}`}
            className="inline-block py-1 underline underline-offset-2 hover:text-white transition-colors duration-fast ease-mech"
          >
            {bout.event_name}
          </Link>
          {bout.weight_class && <> · {bout.weight_class}</>}
        </div>
        {!upcoming && resultDetail(bout) && (
          <div className="font-mono text-label-sm text-ufc-gray-1 mt-1">
            <span className="sr-only">Result: </span>
            {resultDetail(bout)}
          </div>
        )}
      </div>
      <div className="col-start-2 row-start-2 sm:col-start-auto sm:row-start-auto font-mono text-label-md text-ufc-gray-2 sm:text-right leading-tight sm:whitespace-nowrap">
        {formatEventDate(bout.date, { year: !upcoming })}
        <span className="sm:hidden"> · </span>
        <br className="hidden sm:inline" />
        <AiMarker bout={bout} fighterId={fighter.id} upcoming={upcoming} />
      </div>
      <Link
        href={`/events/${bout.event_id}/fights/${bout.fight_id}`}
        aria-label={`Fight details: ${fighter.name} vs ${bout.opponent_name}`}
        className="col-start-3 row-start-1 row-span-2 sm:col-start-auto sm:row-start-auto sm:row-span-1 text-ufc-red font-display text-2xl hover:text-white transition-colors duration-fast ease-mech"
      >
        →
      </Link>
    </div>
  );
}

function SectionEmpty({ text }: { text: string }) {
  return (
    <div className="border border-ufc-border-soft px-4 sm:px-6 py-4 font-mono text-label-sm text-ufc-gray-2">
      {text}
    </div>
  );
}

export default function FighterProfilePage() {
  const params = useParams<{ fighterId: string }>();
  const fighterId = params.fighterId;
  const [fighter, setFighter] = useState<FighterData | null>(null);
  const [upcoming, setUpcoming] = useState<Bout[]>([]);
  const [history, setHistory] = useState<Bout[]>([]);
  const [streak, setStreak] = useState<Streak | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState(false);

  function refetch() {
    setLoading(true);
    setNotFound(false);
    setError(false);
    load();
  }

  async function load() {
    try {
      const res = await fetch(`/api/fighters/${fighterId}`);
      if (res.status === 404 || res.status === 400) {
        setNotFound(true);
        return;
      }
      if (!res.ok) {
        setError(true);
        return;
      }
      const data = await res.json();
      setFighter(data.fighter);
      setUpcoming(Array.isArray(data.upcoming) ? data.upcoming : []);
      setHistory(Array.isArray(data.history) ? data.history : []);
      setStreak(data.streak ?? null);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fighterId]);

  if (loading) {
    return (
      <div className="flex flex-col gap-8">
        <PageTitle title="Fighter" />
        <Skeleton kind="card" count={1} />
        <Skeleton kind="row" count={6} />
      </div>
    );
  }

  if (notFound) {
    return (
      <>
        <PageTitle title="Fighter not found" />
        <EmptyState
          label="NO FIGHTER"
          title="That fighter isn't in the database"
          body="They may need to be scraped, or the URL is wrong."
          cta={
            <Link
              href="/fighters"
              className="font-mono text-label-md uppercase border border-white text-white px-4 py-2 hover:text-ufc-red hover:border-ufc-red transition-colors duration-fast ease-mech"
            >
              ← Fighters
            </Link>
          }
        />
      </>
    );
  }

  if (error || !fighter) {
    return (
      <>
        <PageTitle title="Fighter" />
        <ErrorState
          title="Couldn't load fighter"
          body="The fighter API returned an error."
          retry={refetch}
        />
      </>
    );
  }

  const record = `${fighter.record_wins}-${fighter.record_losses}-${fighter.record_draws}`;
  const division = [fighter.weight_class, fighter.stance ? `${fighter.stance} stance` : null]
    .filter(Boolean)
    .join(" · ");
  const age = ageFromDob(fighter.dob);

  return (
    <div>
      <PageTitle title={fighter.name} />
      <Link
        href="/fighters"
        className="font-mono text-label-sm text-ufc-gray-2 tracking-[2px] hover:text-white transition-colors duration-fast ease-mech"
      >
        ← FIGHTERS / {fighter.name.toUpperCase()}
      </Link>

      <div className="grid grid-cols-[auto_minmax(0,1fr)] sm:grid-cols-[auto_minmax(0,1fr)_auto] gap-4 sm:gap-6 items-end border-b border-ufc-border pt-3.5 pb-6 mb-7">
        <div className="w-24 h-24 sm:w-36 sm:h-36 border border-ufc-border bg-ufc-darker overflow-hidden flex-shrink-0">
          <FighterPhoto src={fighter.photo_url} alt="" inColor />
        </div>
        <div className="min-w-0">
          {division && (
            <div className="font-mono text-label-sm text-ufc-gold uppercase">{division}</div>
          )}
          <h1 className="font-display text-display-lg text-white mt-1.5 break-words">
            {fighter.name}
          </h1>
          {fighter.nickname && (
            <div className="font-mono text-label-sm text-ufc-gray-1 uppercase mt-1">
              &quot;{fighter.nickname}&quot;
            </div>
          )}
          {fighter.team && (
            <div className="font-mono text-label-sm text-ufc-gray-2 uppercase mt-1">
              {fighter.team}
            </div>
          )}
        </div>
        <div className="col-span-2 sm:col-span-1 flex flex-wrap items-end gap-4 sm:flex-col sm:items-end sm:gap-2 sm:text-right">
          <div>
            <div className="font-mono text-label-sm text-ufc-gray-2">RECORD W-L-D</div>
            <div className="font-display text-display-md text-white tabular-nums mt-1">{record}</div>
          </div>
          {streak && (
            <div
              className={`font-mono text-label-md border-2 px-2 py-1 ${
                streak.type === "W"
                  ? "border-ufc-teal text-ufc-teal"
                  : "border-ufc-red text-ufc-red"
              }`}
              title={`${streak.count} ${streak.type === "W" ? "win" : "loss"} streak in database`}
            >
              <span className="text-ufc-gray-2">STREAK </span>
              {streak.type}
              {streak.count}
            </div>
          )}
          <Link
            href={`/fighters/compare?a=${fighter.id}`}
            className="font-mono text-label-md uppercase border border-white text-white px-3 py-1 hover:text-ufc-red hover:border-ufc-red transition-colors duration-fast ease-mech"
          >
            Compare<span className="sr-only"> {fighter.name} with another fighter</span>
          </Link>
        </div>
      </div>

      <SectionRule
        title="UPCOMING"
        color="red"
        meta={`${upcoming.length} ${upcoming.length === 1 ? "BOUT" : "BOUTS"}`}
      />
      {upcoming.length === 0 ? (
        <SectionEmpty text="NO UPCOMING BOUTS IN DATABASE" />
      ) : (
        upcoming.map((b, i) => (
          <BoutRow key={b.fight_id} bout={b} index={i + 1} fighter={fighter} upcoming />
        ))
      )}

      <SectionRule title="FIGHT HISTORY" color="gray" meta="IN DATABASE" />
      {history.length === 0 ? (
        <SectionEmpty text="NO PAST BOUTS IN DATABASE" />
      ) : (
        history.map((b, i) => (
          <BoutRow key={b.fight_id} bout={b} index={i + 1} fighter={fighter} upcoming={false} />
        ))
      )}

      <SectionRule title="PHYSICAL" color="gold" />
      <div className="grid grid-cols-3 gap-2">
        <StatTile label="Height" value={fighter.height} />
        <StatTile label="Reach" value={fighter.reach} />
        <StatTile label="Age" value={age} />
      </div>

      <SectionRule title="PERFORMANCE" color="gray" />
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <StatTile label="Sig Str / Min" value={fighter.sig_strikes_per_min} />
        <StatTile label="Str Accuracy" value={fighter.striking_accuracy} suffix="%" />
        <StatTile label="Str Absorbed / Min" value={fighter.strikes_absorbed_per_min} />
        <StatTile label="TD Avg / 15m" value={fighter.takedown_avg} />
        <StatTile label="TD Accuracy" value={fighter.takedown_accuracy} suffix="%" />
        <StatTile label="TD Defense" value={fighter.takedown_defense} suffix="%" />
        <StatTile label="Sub Avg / 15m" value={fighter.submission_avg} />
      </div>
    </div>
  );
}
