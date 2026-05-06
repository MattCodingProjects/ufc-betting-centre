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

  if (!data) return <div className="text-gray-500 text-center py-16">Loading...</div>;

  const { fighterA, fighterB, predictions, recommendedBets, socialPosts } = data;

  const aiPrediction = predictions.find((p: any) => p.source_type === "ai");
  const criticPicks = predictions.filter((p: any) => p.source_type === "critic");

  const aiProbA = predictions.find(
    (p: any) => p.source_type === "ai" && p.picked_fighter_id === fighterA.id
  );
  const aiProbB = predictions.find(
    (p: any) => p.source_type === "ai" && p.picked_fighter_id === fighterB.id
  );

  return (
    <div>
      <Link
        href={`/events/${eventId}`}
        className="text-gray-500 hover:text-white text-sm transition-colors"
      >
        &larr; Back to Fight Card
      </Link>

      <FighterHead2Head
        fighterA={fighterA}
        fighterB={fighterB}
        probabilityA={aiProbA?.confidence ?? null}
        probabilityB={aiProbB?.confidence ?? null}
      />

      <div className="space-y-4 mt-6">
        <AIPrediction
          reasoning={aiPrediction?.reasoning ?? null}
          confidence={aiPrediction?.confidence ?? null}
          pickedFighterName={
            aiPrediction
              ? aiPrediction.picked_fighter_id === fighterA.id
                ? fighterA.name
                : fighterB.name
              : null
          }
        />

        <RecommendedBet bets={recommendedBets} />

        <CriticPicks
          picks={criticPicks}
          fighterAId={fighterA.id}
          fighterAName={fighterA.name}
          fighterBName={fighterB.name}
        />

        <TaleOfTheTape fighterA={fighterA} fighterB={fighterB} />

        <SocialFeed posts={socialPosts} />
      </div>
    </div>
  );
}
