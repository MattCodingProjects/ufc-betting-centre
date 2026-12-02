"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import FighterHead2Head from "@/components/FighterHead2Head";
import AIPrediction from "@/components/AIPrediction";
import RecommendedBet from "@/components/RecommendedBet";
import CriticPicks from "@/components/CriticPicks";
import TaleOfTheTape from "@/components/TaleOfTheTape";
import SocialFeed from "@/components/SocialFeed";
import SectionRule from "@/components/SectionRule";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";
import type {
  Fight,
  Fighter,
  Prediction,
  RecommendedBet as RecommendedBetRow,
  SocialPost,
} from "@/lib/types";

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

  useEffect(() => {
    // Data fetch on mount and when the route params change. The synchronous setLoading(true)/setError(...) inside
    // matches the initial state here, so it does not cascade a render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  if (loading) {
    return (
      <div className="space-y-6">
        <Skeleton kind="card" count={1} />
        <Skeleton kind="row" count={8} />
      </div>
    );
  }

  if (error) {
    return (
      <ErrorState
        title="Couldn't load fight"
        body="The fight API returned an error."
        retry={load}
      />
    );
  }

  if (!data || data.error) {
    return (
      <EmptyState
        label="NO FIGHT"
        title="That fight isn't in the database"
        body="It may not have been scraped yet, or the ID is wrong."
      />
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
      ? `CONSENSUS · ${criticForA}-${criticForB} ${criticConsensus}`
      : "NO PICKS YET";

  const eventName = event?.name ?? "EVENT";
  const weightClass = fight?.weight_class ?? "";
  const cardLabel = boutLabel ?? (fight?.card_position === "main" ? "MAIN CARD" : "PRELIM");

  return (
    <div>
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

      <FighterHead2Head
        fighterA={fighterA}
        fighterB={fighterB}
        probabilityA={aiProbA?.confidence ?? null}
        probabilityB={aiProbB?.confidence ?? null}
      />

      <SectionRule
        title="AI PREDICTION"
        color="red"
        meta={
          aiPrediction
            ? `CLAUDE · ${Math.round(aiPrediction.confidence * 100)}% CONFIDENCE`
            : "PENDING"
        }
      />
      <AIPrediction
        reasoning={aiReasoning}
        confidence={aiPrediction?.confidence ?? null}
        pickedFighterName={aiPickedName}
        methodOfVictory={aiPrediction?.method_of_victory ?? null}
      />

      <SectionRule
        title="RECOMMENDED BETS"
        color="gold"
        meta={`${recommendedBets.length} PICKS`}
      />
      <RecommendedBet bets={recommendedBets} />

      <SectionRule title="CRITIC PICKS" color="red" meta={criticMeta} />
      <CriticPicks
        picks={criticPicks}
        fighterAId={fighterA.id}
        fighterAName={fighterA.name}
        fighterBName={fighterB.name}
        aiPickedFighterId={aiPickedFighterId}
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
  );
}
