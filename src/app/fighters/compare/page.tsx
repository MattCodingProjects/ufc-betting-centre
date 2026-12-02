"use client";

import { Suspense, useEffect, useId, useState, type ReactNode } from "react";
import PageTitle from "@/components/PageTitle";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import FighterHead2Head from "@/components/FighterHead2Head";
import TaleOfTheTape from "@/components/TaleOfTheTape";
import SectionRule from "@/components/SectionRule";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";
import { formatEventDate } from "@/lib/dates";
import { formatMethod } from "@/lib/fighters";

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
  sig_strikes_per_min: number | null;
  striking_accuracy: number | null;
  strikes_absorbed_per_min: number | null;
  takedown_avg: number | null;
  takedown_accuracy: number | null;
  takedown_defense: number | null;
  submission_avg: number | null;
  photo_url: string | null;
}

interface Bout {
  fight_id: number;
  event_id: number;
  event_name: string;
  date: string;
  winner_id: number | null;
  opponent_id: number;
  opponent_name: string;
  result: string;
  result_method?: string | null;
  result_round?: number | null;
  result_time?: string | null;
}

interface FighterDetail {
  fighter: FighterData;
  upcoming: Bout[];
  history: Bout[];
}

interface SearchOption {
  id: number;
  name: string;
  nickname: string | null;
  record: string;
  weight_class: string | null;
}

type Slot = "a" | "b";
type Loaded =
  | { status: "ok"; detail: FighterDetail }
  | { status: "notfound" }
  | { status: "error" };

const ID_RE = /^[1-9]\d{0,15}$/;
const PICKER_LIMIT = 8;
const DEBOUNCE_MS = 200;

function parseFighterId(raw: string | null): number | null {
  if (raw === null || !ID_RE.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) ? n : null;
}

function replaceIds(a: number | null, b: number | null) {
  const p = new URLSearchParams();
  if (a !== null) p.set("a", String(a));
  if (b !== null) p.set("b", String(b));
  const qs = p.toString();
  // Next.js syncs history.replaceState with useSearchParams (state must be null).
  window.history.replaceState(null, "", `${window.location.pathname}${qs ? `?${qs}` : ""}`);
}

const BUTTON =
  "font-mono text-label-md uppercase border px-3 py-2 transition-colors duration-fast ease-mech";
const BUTTON_OUTLINE = `${BUTTON} border-ufc-border text-ufc-gray-1 hover:text-white hover:border-white`;

function FighterPicker({
  label,
  current,
  excludeId,
  onSelect,
}: {
  label: string;
  current: string | null;
  excludeId: number | null;
  onSelect: (id: number) => void;
}) {
  const id = useId();
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [results, setResults] = useState<{ q: string; items: SearchOption[]; error: boolean } | null>(null);
  const query = text.trim();
  // Announces a pick once the parent has loaded the chosen fighter's name.
  const [awaitingPick, setAwaitingPick] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [prevCurrent, setPrevCurrent] = useState(current);
  if (current !== prevCurrent) {
    setPrevCurrent(current);
    if (awaitingPick && current) {
      setAwaitingPick(false);
      setAnnouncement(`${current} selected as ${label.toLowerCase()}`);
    }
  }

  useEffect(() => {
    if (!query) return;
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ q: query, scope: "all", limit: String(PICKER_LIMIT + 1) });
        const res = await fetch(`/api/fighters/search?${params}`, { signal: ctrl.signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as { fighters: SearchOption[] };
        setResults({ q: query, items: data.fighters, error: false });
        setActive(0);
      } catch (err) {
        if (ctrl.signal.aborted) return;
        console.error("fighter picker search failed:", err);
        setResults({ q: query, items: [], error: true });
      }
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [query]);

  const ready = query !== "" && results?.q === query;
  const options = ready ? results.items.filter((o) => o.id !== excludeId).slice(0, PICKER_LIMIT) : [];
  const expanded = open && query !== "";
  const activeIndex = Math.min(active, options.length - 1);

  function close() {
    setOpen(false);
    setActive(0);
  }

  function choose(option: SearchOption) {
    setAwaitingPick(true);
    setAnnouncement("");
    onSelect(option.id);
    setText("");
    close();
  }

  let listStatus: string | null = null;
  if (expanded) {
    if (!ready) listStatus = "SEARCHING";
    else if (results.error) listStatus = "SEARCH FAILED";
    else if (options.length === 0) listStatus = "NO FIGHTERS FOUND";
  }
  // Screen reader status for the open list (with a result count), else the last pick.
  const statusText = expanded
    ? listStatus
      ? listStatus.toLowerCase()
      : `${options.length} ${options.length === 1 ? "fighter" : "fighters"} found`
    : announcement;

  return (
    <div className="min-w-0">
      <label htmlFor={`${id}-input`} className="block font-mono text-label-sm text-ufc-gray-2 mb-1">
        {label}
      </label>
      <div className="relative">
        <input
          id={`${id}-input`}
          type="text"
          role="combobox"
          aria-expanded={expanded}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={expanded && activeIndex >= 0 ? `${id}-opt-${activeIndex}` : undefined}
          aria-describedby={`${id}-current`}
          value={text}
          placeholder="SEARCH BY NAME"
          autoComplete="off"
          spellCheck={false}
          maxLength={100}
          onChange={(e) => {
            setText(e.target.value);
            setAnnouncement("");
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={close}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              if (!expanded) {
                // Reopening starts from the first option again.
                setOpen(true);
                setActive(0);
              } else {
                setActive(Math.min(activeIndex + 1, options.length - 1));
              }
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive(Math.max(activeIndex - 1, 0));
            } else if (e.key === "Enter") {
              if (expanded && activeIndex >= 0 && options[activeIndex]) {
                e.preventDefault();
                choose(options[activeIndex]);
              }
            } else if (e.key === "Escape") {
              if (expanded) {
                e.preventDefault();
                close();
              } else {
                setText("");
              }
            }
          }}
          className="w-full min-w-0 bg-ufc-darker border border-ufc-gray-1 text-white font-mono text-body px-3 py-2 placeholder:text-ufc-gray-2 focus:border-ufc-gold"
        />
        <div
          hidden={!expanded}
          className="absolute left-0 right-0 top-full z-20 border border-ufc-border bg-ufc-darker shadow-[0_12px_30px_rgba(0,0,0,0.6)]"
        >
          <ul
            id={`${id}-list`}
            role="listbox"
            aria-label={`${label} results`}
            className="max-h-80 overflow-y-auto"
          >
            {options.map((o, i) => (
              <li
                key={o.id}
                id={`${id}-opt-${i}`}
                role="option"
                aria-selected={i === activeIndex}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setActive(i)}
                onClick={() => choose(o)}
                className={`cursor-pointer px-3 py-2 border-b border-ufc-border-soft last:border-b-0 ${
                  i === activeIndex ? "bg-ufc-dark text-ufc-red" : "text-white"
                }`}
              >
                <div className="font-display text-display-sm uppercase break-words">{o.name}</div>
                <div className="font-mono text-label-sm text-ufc-gray-2 uppercase mt-0.5">
                  {o.record}
                  {o.weight_class ? ` · ${o.weight_class}` : ""}
                  {o.nickname ? ` · "${o.nickname}"` : ""}
                </div>
              </li>
            ))}
          </ul>
          {/* Visual copy; the status region below announces it. */}
          {listStatus && (
            <div aria-hidden="true" className="px-3 py-2 font-mono text-label-sm text-ufc-gray-2">
              {listStatus}
            </div>
          )}
        </div>
        <div role="status" className="sr-only">
          {statusText}
        </div>
      </div>
      <div id={`${id}-current`} className="font-mono text-label-sm text-ufc-gray-1 uppercase mt-1 truncate">
        {current ? (
          <>
            <span className="text-ufc-gray-2">SELECTED </span>
            {current}
          </>
        ) : (
          <span className="text-ufc-gray-2">NONE SELECTED</span>
        )}
      </div>
    </div>
  );
}

function meetingLabel(bout: Bout, a: FighterData, b: FighterData): string {
  if (bout.result === "PENDING") return formatEventDate(bout.date, { year: true });
  const method = formatMethod(bout.result_method);
  const round = bout.result_round ? `R${bout.result_round}${bout.result_time ? ` ${bout.result_time}` : ""}` : null;
  const how = [method, round].filter(Boolean).join(" ");
  let outcome = "NO RESULT";
  if (bout.result === "W") outcome = `${a.name.toUpperCase()} WON`;
  else if (bout.result === "L") outcome = `${b.name.toUpperCase()} WON`;
  else if (bout.result === "D") outcome = "DRAW";
  else if (bout.result === "NC") outcome = "NO CONTEST";
  return [formatEventDate(bout.date, { year: true }), how ? `${outcome} BY ${how}` : outcome].join(" · ");
}

function Meetings({ a, b }: { a: FighterDetail; b: FighterData }) {
  const upcoming = a.upcoming.filter((x) => x.opponent_id === b.id);
  const past = a.history.filter((x) => x.opponent_id === b.id);
  if (upcoming.length === 0 && past.length === 0) return null;
  const rows = [
    ...upcoming.map((bout) => ({ bout, title: "SCHEDULED TO MEET", tone: "border-ufc-red" })),
    ...past.map((bout) => ({ bout, title: "PREVIOUSLY MET", tone: "border-ufc-border" })),
  ];
  return (
    <div className="mt-4 flex flex-col gap-2">
      {rows.map(({ bout, title, tone }) => (
        <Link
          key={bout.fight_id}
          href={`/events/${bout.event_id}/fights/${bout.fight_id}`}
          className={`group grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-2 ${tone} bg-ufc-dark px-4 py-3 hover:border-white transition-colors duration-fast ease-mech`}
        >
          <div className="min-w-0">
            <div className="font-mono text-label-md text-ufc-red">{title}</div>
            <div className="font-display text-display-sm text-white uppercase mt-1 break-words">{bout.event_name}</div>
            <div className="font-mono text-label-sm text-ufc-gray-1 mt-1 break-words">
              {meetingLabel(bout, a.fighter, b)}
            </div>
          </div>
          <span aria-hidden="true" className="font-display text-2xl text-ufc-red group-hover:text-white transition-colors duration-fast ease-mech">
            →
          </span>
          <span className="sr-only">Open fight details</span>
        </Link>
      ))}
    </div>
  );
}

function useFighter(id: number | null, reloadToken: number) {
  const [loaded, setLoaded] = useState<{ id: number; token: number; value: Loaded } | null>(null);
  useEffect(() => {
    if (id === null) return;
    const ctrl = new AbortController();
    (async () => {
      let value: Loaded;
      try {
        const res = await fetch(`/api/fighters/${id}`, { signal: ctrl.signal });
        if (res.status === 404 || res.status === 400) value = { status: "notfound" };
        else if (!res.ok) value = { status: "error" };
        else value = { status: "ok", detail: (await res.json()) as FighterDetail };
      } catch (err) {
        if (ctrl.signal.aborted) return;
        console.error("compare: fighter load failed:", err);
        value = { status: "error" };
      }
      setLoaded({ id, token: reloadToken, value });
    })();
    return () => ctrl.abort();
  }, [id, reloadToken]);
  if (id === null || !loaded || loaded.id !== id || loaded.token !== reloadToken) return null;
  return loaded.value;
}

function CompareView() {
  const searchParams = useSearchParams();
  const rawA = searchParams.get("a");
  const rawB = searchParams.get("b");
  const idA = parseFighterId(rawA);
  const idB = parseFighterId(rawB);
  const [reloadToken, setReloadToken] = useState(0);
  const loadedA = useFighter(idA, reloadToken);
  const loadedB = useFighter(idB, reloadToken);

  const detailA = loadedA?.status === "ok" ? loadedA.detail : null;
  const detailB = loadedB?.status === "ok" ? loadedB.detail : null;

  function select(slot: Slot, id: number) {
    if (slot === "a") replaceIds(id, idB);
    else replaceIds(idA, id);
  }

  const invalid: string[] = [];
  if (rawA !== null && rawA !== "" && idA === null) invalid.push("A");
  if (rawB !== null && rawB !== "" && idB === null) invalid.push("B");
  const missing: string[] = [];
  if (loadedA?.status === "notfound") missing.push("A");
  if (loadedB?.status === "notfound") missing.push("B");

  let body: ReactNode;
  if (invalid.length > 0) {
    body = (
      <EmptyState
        label="INVALID FIGHTER"
        title={`Fighter ${invalid.join(" and ")} ${invalid.length > 1 ? "aren't" : "isn't"} a valid id`}
        body="Pick the fighters again with the search boxes above."
      />
    );
  } else if (idA === null || idB === null) {
    const nextOpponents = detailA && idB === null ? detailA.upcoming : [];
    body = (
      <EmptyState
        label={idA === null && idB === null ? "PICK TWO FIGHTERS" : "PICK A SECOND FIGHTER"}
        title="Search for a fighter on each side"
        body="Compare records, physical stats and the tale of the tape side by side."
        cta={
          nextOpponents.length > 0 ? (
            <div className="flex flex-wrap justify-center gap-2">
              {nextOpponents.map((bout) => (
                <button
                  key={bout.fight_id}
                  type="button"
                  onClick={() => select("b", bout.opponent_id)}
                  className={BUTTON_OUTLINE}
                >
                  vs {bout.opponent_name}
                </button>
              ))}
            </div>
          ) : undefined
        }
      />
    );
  } else if (idA === idB) {
    body = (
      <EmptyState
        label="SAME FIGHTER"
        title="Pick two different fighters"
        body="Both sides point at the same fighter."
      />
    );
  } else if (missing.length > 0) {
    body = (
      <EmptyState
        label="NO FIGHTER"
        title={`Fighter ${missing.join(" and ")} ${missing.length > 1 ? "aren't" : "isn't"} in the database`}
        body="They may need to be scraped, or the link is out of date. Pick again above."
      />
    );
  } else if (loadedA?.status === "error" || loadedB?.status === "error") {
    body = (
      <ErrorState
        title="Couldn't load fighters"
        body="The fighter API returned an error."
        retry={() => setReloadToken((n) => n + 1)}
      />
    );
  } else if (!detailA || !detailB) {
    body = (
      <div className="flex flex-col gap-8">
        <Skeleton kind="card" count={1} />
        <Skeleton kind="row" count={6} />
      </div>
    );
  } else {
    const a = detailA.fighter;
    const b = detailB.fighter;
    body = (
      <>
        <FighterHead2Head
          fighterA={a}
          fighterB={b}
          probabilityA={null}
          probabilityB={null}
          showProbability={false}
          contextLabelA={a.weight_class ?? "FIGHTER A"}
          contextLabelB={b.weight_class ?? "FIGHTER B"}
        />
        <Meetings a={detailA} b={b} />
        <SectionRule title="TALE OF THE TAPE" color="gray" meta="SIDE BY SIDE" />
        <TaleOfTheTape fighterA={a} fighterB={b} />
      </>
    );
  }

  const nameA = detailA?.fighter.name ?? null;
  const nameB = detailB?.fighter.name ?? null;

  return (
    <div>
      <PageTitle title={nameA && nameB ? `Compare: ${nameA} vs ${nameB}` : "Compare"} />
      <Link
        href="/fighters"
        className="font-mono text-label-sm text-ufc-gray-2 tracking-[2px] hover:text-white transition-colors duration-fast ease-mech"
      >
        ← FIGHTERS / COMPARE
      </Link>
      <div className="flex justify-between items-end gap-4 border-b border-ufc-border pt-3.5 pb-3 mb-6">
        <div>
          <div className="font-mono text-label-sm text-ufc-gray-2">[ HEAD TO HEAD ]</div>
          <h1 className="font-display text-display-lg text-white mt-1">COMPARE</h1>
        </div>
      </div>

      <div className="border border-ufc-border bg-ufc-dark p-4 mb-8 grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] gap-4 md:items-start">
        <FighterPicker
          label="FIGHTER A"
          current={nameA}
          excludeId={idB}
          onSelect={(id) => select("a", id)}
        />
        <div className="flex md:pt-5 justify-center">
          <button
            type="button"
            onClick={() => replaceIds(idB, idA)}
            disabled={idA === null && idB === null}
            className={`${BUTTON_OUTLINE} disabled:opacity-40 disabled:pointer-events-none`}
          >
            Swap<span className="sr-only"> fighters A and B</span>
          </button>
        </div>
        <FighterPicker
          label="FIGHTER B"
          current={nameB}
          excludeId={idA}
          onSelect={(id) => select("b", id)}
        />
      </div>

      {body}
    </div>
  );
}

export default function ComparePage() {
  // useSearchParams needs a Suspense boundary so the shell can prerender.
  return (
    <Suspense
      fallback={
        <div className="flex flex-col gap-8">
          <PageTitle title="Compare" />
          <Skeleton kind="card" count={1} />
          <Skeleton kind="row" count={6} />
        </div>
      }
    >
      <CompareView />
    </Suspense>
  );
}
