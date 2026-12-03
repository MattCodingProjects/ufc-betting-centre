"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import FighterHead2Head from "@/components/FighterHead2Head";
import AIPrediction, { winProbabilityLabel } from "@/components/AIPrediction";
import { FightResultBanner, fightOutcome, pickOutcome } from "@/components/FightResult";
import { LogBetFightContext } from "@/components/LogBetDialog";
import RecommendedBet from "@/components/RecommendedBet";
import ValuePanel from "@/components/ValuePanel";
import CriticPicks from "@/components/CriticPicks";
import TaleOfTheTape from "@/components/TaleOfTheTape";
import SocialFeed from "@/components/SocialFeed";
import SectionRule from "@/components/SectionRule";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";
import PageTitle from "@/components/PageTitle";
import { eventDayState } from "@/lib/dates";
import type {
  Fight,
  Fighter,
  Prediction,
  RecommendedBet as RecommendedBetRow,
  SocialPost,
} from "@/lib/types";
import type { OddsResponse } from "@/lib/odds";

interface FightEventSummary {
  id: number;
  name: string;
  date: string;
  venue: string;
}

type BoutLabel = "MAIN EVENT" | "CO-MAIN" | "MAIN CARD" | "PRELIM";

interface FightDetailData {
  error?: string;
  fight: Fight;
  event: FightEventSummary;
  boutLabel: BoutLabel;
  fighterA: Fighter;
  fighterB: Fighter;
  predictions: Prediction[];
  recommendedBets: RecommendedBetRow[];
  socialPosts: SocialPost[];
}

export default function FightDetailPage() {
  const params = useParams();
  const eventId = params.eventId;
  const fightId = params.fightId;
  const [data, setData] = useState<FightDetailData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(false);
    try {
      const res = await fetch(`/api/events/${eventId}/fights/${fightId}`);
      if (!res.ok && res.status !== 404 && res.status !== 400) {
        throw new Error("fetch failed");
      }
      const json = await res.json();
      setData(json);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [eventId, fightId]);

  // Odds load separately so adding a price reloads only the value panel.
  const [odds, setOdds] = useState<OddsResponse | null>(null);
  const [oddsStatus, setOddsStatus] = useState<"loading" | "error" | "ready">("loading");
  const [oddsFetchedAt, setOddsFetchedAt] = useState(0);

  const loadOdds = useCallback(async () => {
    const id = typeof fightId === "string" ? fightId : "";
    try {
      const res = await fetch(`/api/odds?fightId=${encodeURIComponent(id)}`);
      if (!res.ok) throw new Error("odds fetch failed");
      const json = (await res.json()) as OddsResponse;
      setOdds(json);
      setOddsFetchedAt(Date.now());
      setOddsStatus("ready");
    } catch {
      setOddsStatus("error");
    }
  }, [fightId]);

  const retryOdds = useCallback(() => {
    setOddsStatus("loading");
    loadOdds();
  }, [loadOdds]);

  useEffect(() => {
    // Same pattern as load() below: fetch on mount and when the fight changes.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadOdds();
  }, [loadOdds]);

  useEffect(() => {
    // Data fetch on mount and when the route params change. The synchronous setLoading(true)/setError(...) inside
    // matches the initial state here, so it does not cascade a render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  if (loading) {
    return (
      <div className="space-y-6">
        <PageTitle title="Fight" />
        <Skeleton kind="card" count={1} />
        <Skeleton kind="row" count={8} />
      </div>
    );
  }

  if (error) {
    return (
      <>
        <PageTitle title="Fight" />
        <ErrorState
          title="Couldn't load fight"
          body="The fight API returned an error."
          retry={load}
        />
      </>
    );
  }

  if (!data || data.error) {
    return (
      <>
        <PageTitle title="Fight not found" />
        <EmptyState
          label="NO FIGHT"
          title="That fight isn't in the database"
          body="It may not have been scraped yet, or the ID is wrong."
        />
      </>
    );
  }

  const {
    fighterA,
    fighterB,
    predictions,
    recommendedBets,
    socialPosts,
    fight,
    event,
    boutLabel,
  } = data;

  const aiRows = predictions.filter((p) => p.source_type === "ai");
  // The AI writes one row per fighter; the winner is the row with the highest
  // confidence. The API already orders rows with reasoning first, so on a
  // confidence tie the first row kept is the one that carries the analysis.
  const aiPrediction = aiRows.reduce<Prediction | undefined>(
    (best, p) => (best === undefined || p.confidence > best.confidence ? p : best),
    undefined
  );
  const aiReasoning =
    aiPrediction?.reasoning ?? aiRows.find((p) => p.reasoning)?.reasoning ?? null;
  const criticPicks = predictions.filter((p) => p.source_type === "critic");

  const aiProbA = aiRows.find((p) => p.picked_fighter_id === fighterA.id);
  const aiProbB = aiRows.find((p) => p.picked_fighter_id === fighterB.id);

  const aiPickedFighterId = aiPrediction?.picked_fighter_id ?? null;
  const aiPickedName =
    aiPickedFighterId === fighterA.id
      ? fighterA.name
      : aiPickedFighterId === fighterB.id
        ? fighterB.name
        : null;

  // Result of a decided fight (winner, or a draw / no contest).
  const outcome = fightOutcome(fight);
  const aiOutcome = pickOutcome(outcome, aiPickedFighterId);
  const criticRight = outcome.winnerId !== null
    ? criticPicks.filter((p) => p.picked_fighter_id === outcome.winnerId).length
    : null;

  const criticForA = criticPicks.filter(
    (p) => p.picked_fighter_id === fighterA.id
  ).length;
  const criticForB = criticPicks.length - criticForA;
  const criticConsensus =
    criticForA === criticForB
      ? "SPLIT"
      : (criticForA > criticForB ? fighterA.name : fighterB.name).toUpperCase();
  const criticMeta =
    criticPicks.length > 0
      ? `CONSENSUS · ${criticForA}-${criticForB} ${criticConsensus}` +
        (criticRight !== null ? ` · ${criticRight}/${criticPicks.length} RIGHT` : "")
      : "NO PICKS YET";

  // A fight with a recorded result takes no new stakes.
  const settled = fight.winner_id != null || fight.result_method != null;
  const eventPast = eventDayState(event?.date) === "past";

  const eventName = event?.name ?? "EVENT";
  const weightClass = fight?.weight_class ?? "";
  const cardLabel = boutLabel ?? (fight?.card_position === "main" ? "MAIN CARD" : "PRELIM");

  return (
    <LogBetFightContext.Provider
      value={{
        fightId: fight.id,
        eventId: event?.id ?? null,
        matchup: `${fighterA.name} vs ${fighterB.name}`,
        eventName: event?.name ?? null,
      }}
    >
      <div>
        <PageTitle title={`${fighterA.name} vs ${fighterB.name}`} />
        {/* The head-to-head below is the visual heading; this names it for the outline. */}
        <h1 className="sr-only">
          {fighterA.name} vs {fighterB.name}
        </h1>
        <div className="font-mono text-label-sm text-ufc-gray-2 mb-4">
          <Link
            href={`/events/${eventId}`}
            className="transition-colors duration-fast ease-mech hover:text-white"
          >
            ← {eventName.toUpperCase()}
          </Link>
          {" / "}
          {cardLabel}
          {weightClass && ` · ${weightClass.toUpperCase()}`}
        </div>

        <FightResultBanner
          outcome={outcome}
          fighterAName={fighterA.name}
          fighterBName={fighterB.name}
          eventPast={eventPast}
          aiOutcome={aiOutcome}
        />

        <FighterHead2Head
          fighterA={fighterA}
          fighterB={fighterB}
          probabilityA={aiProbA?.confidence ?? null}
          probabilityB={aiProbB?.confidence ?? null}
          {...(outcome.resolved ? { winnerSide: outcome.winnerSide } : {})}
        />

        <SectionRule
          title="AI PREDICTION"
          color="red"
          meta={
            aiPrediction
              ? `CLAUDE · ${winProbabilityLabel(aiPrediction.confidence)}`
              : "PENDING"
          }
        />
        <AIPrediction
          reasoning={aiReasoning}
          confidence={aiPrediction?.confidence ?? null}
          pickedFighterName={aiPickedName}
          methodOfVictory={aiPrediction?.method_of_victory ?? null}
          outcome={aiOutcome}
        />

        <ValuePanel
          fightId={fight.id}
          sides={[
            { id: fighterA.id, name: fighterA.name, modelProb: aiProbA?.confidence ?? null },
            { id: fighterB.id, name: fighterB.name, modelProb: aiProbB?.confidence ?? null },
          ]}
          odds={odds}
          status={oddsStatus}
          onRetry={retryOdds}
          onChanged={loadOdds}
          now={oddsFetchedAt}
          settled={settled}
        />

        <SectionRule
          title="RECOMMENDED BETS"
          color="gold"
          meta={`${recommendedBets.length} PICKS`}
        />
        <RecommendedBet
          bets={recommendedBets}
          fightId={fight.id}
          sides={[
            { id: fighterA.id, modelProb: aiProbA?.confidence ?? null },
            { id: fighterB.id, modelProb: aiProbB?.confidence ?? null },
          ]}
          odds={oddsStatus === "ready" ? odds : null}
          onOddsChanged={loadOdds}
          now={oddsFetchedAt}
          settled={settled}
        />

        <SectionRule title="CRITIC PICKS" color="red" meta={criticMeta} />
        <CriticPicks
          picks={criticPicks}
          fighterAId={fighterA.id}
          fighterAName={fighterA.name}
          fighterBName={fighterB.name}
          aiPickedFighterId={aiPickedFighterId}
          {...(outcome.resolved ? { winnerId: outcome.winnerId } : {})}
        />

        <SectionRule title="TALE OF THE TAPE" color="gray" meta="SIDE BY SIDE" />
        <TaleOfTheTape fighterA={fighterA} fighterB={fighterB} />

        <SectionRule
          title="SOCIAL FEED"
          color="gray"
          meta={`${socialPosts.length} POSTS · X + REDDIT`}
        />
        <SocialFeed posts={socialPosts} />
      </div>
    </LogBetFightContext.Provider>
  );
}
