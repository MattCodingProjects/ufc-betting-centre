"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import FighterHead2Head from "@/components/FighterHead2Head";
import AIPrediction from "@/components/AIPrediction";
import RecommendedBet from "@/components/RecommendedBet";
import CriticPicks from "@/components/CriticPicks";
import TaleOfTheTape from "@/components/TaleOfTheTape";
import SocialFeed from "@/components/SocialFeed";
import SectionRule from "@/components/SectionRule";

export default function FightDetailPage() {
  const params = useParams();
  const eventId = params.eventId;
  const fightId = params.fightId;
  const [data, setData] = useState<any>(null);

  useEffect(() => {
    async function load() {
      const res = await fetch(`/api/events/${eventId}/fights/${fightId}`);
      const json = await res.json();
      setData(json);
    }
    load();
  }, [eventId, fightId]);

  if (!data) {
    return (
      <div className="text-ufc-gray-2 text-center py-16 font-mono text-xs">
        LOADING...
      </div>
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
  } = data;

  const aiPrediction = predictions.find((p: any) => p.source_type === "ai");
  const criticPicks = predictions.filter((p: any) => p.source_type === "critic");

  const aiProbA = predictions.find(
    (p: any) => p.source_type === "ai" && p.picked_fighter_id === fighterA.id
  );
  const aiProbB = predictions.find(
    (p: any) => p.source_type === "ai" && p.picked_fighter_id === fighterB.id
  );

  const aiPickedFighterId = aiPrediction?.picked_fighter_id ?? null;
  const aiPickedName =
    aiPickedFighterId === fighterA.id
      ? fighterA.name
      : aiPickedFighterId === fighterB.id
        ? fighterB.name
        : null;

  const criticForA = criticPicks.filter(
    (p: any) => p.picked_fighter_id === fighterA.id
  ).length;
  const criticForB = criticPicks.length - criticForA;
  const criticConsensusName = criticForA >= criticForB ? fighterA.name : fighterB.name;
  const criticMeta =
    criticPicks.length > 0
      ? `CONSENSUS · ${criticForA}-${criticForB} ${criticConsensusName.toUpperCase()}`
      : "NO PICKS YET";

  const eventName = event?.name ?? "EVENT";
  const weightClass = fight?.weight_class ?? "";
  const cardLabel =
    fight?.card_position === "main"
      ? fight?.bout_order === 1
        ? "MAIN EVENT"
        : "MAIN CARD"
      : "PRELIM";

  return (
    <div>
      <div className="font-mono text-[11px] text-ufc-gray-2 tracking-[2px] mb-4">
        <Link
          href={`/events/${eventId}`}
          className="hover:text-white transition-colors"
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
        reasoning={aiPrediction?.reasoning ?? null}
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
