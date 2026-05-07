"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";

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

interface RecentFight {
  id: number;
  event_name: string;
  date: string;
  opponent_name: string;
  weight_class: string;
}

export default function FighterProfilePage() {
  const params = useParams();
  const router = useRouter();
  const fighterId = params.fighterId;
  const [fighter, setFighter] = useState<FighterData | null>(null);
  const [recentFights, setRecentFights] = useState<RecentFight[]>([]);

  useEffect(() => {
    async function load() {
      const res = await fetch(`/api/fighters/${fighterId}`);
      const data = await res.json();
      setFighter(data.fighter);
      setRecentFights(data.recentFights);
    }
    load();
  }, [fighterId]);

  if (!fighter) return <div className="text-gray-500 text-center py-16">Loading...</div>;

  const record = `${fighter.record_wins}-${fighter.record_losses}-${fighter.record_draws}`;

  function stat(label: string, value: number | string | null, suffix = "") {
    return (
      <div className="bg-ufc-dark p-3 rounded text-center">
        <p className="text-gray-500 text-xs uppercase">{label}</p>
        <p className="text-white font-bold text-lg">{value != null ? `${value}${suffix}` : "—"}</p>
      </div>
    );
  }

  return (
    <div>
      <button
        onClick={() => router.back()}
        className="text-gray-500 hover:text-white text-sm transition-colors"
      >
        &larr; Back
      </button>

      <div className="flex items-center gap-6 mt-4 mb-8">
        <div className="w-24 h-24 bg-ufc-border rounded-full overflow-hidden flex-shrink-0">
          {fighter.photo_url && (
            <img
              src={fighter.photo_url}
              alt={fighter.name}
              className="w-full h-full object-cover"
              style={{ objectPosition: "50% 12%" }}
            />
          )}
        </div>
        <div>
          <h1 className="text-white font-black text-2xl">{fighter.name}</h1>
          {fighter.nickname && (
            <p className="text-gray-500 text-sm">&quot;{fighter.nickname}&quot;</p>
          )}
          <p className="text-ufc-gold text-sm mt-1">
            {fighter.weight_class || "Unknown"} &bull; {fighter.stance || "Unknown"}
          </p>
          <p className="text-ufc-gold font-bold text-lg">{record}</p>
          {fighter.team && <p className="text-gray-500 text-sm">{fighter.team}</p>}
        </div>
      </div>

      <h2 className="label-text text-ufc-gold mb-3">Physical</h2>
      <div className="grid grid-cols-3 gap-3 mb-8">
        {stat("Height", fighter.height)}
        {stat("Reach", fighter.reach)}
        {stat("Age", fighter.dob ? String(Math.floor((Date.now() - new Date(fighter.dob).getTime()) / 31557600000)) : null)}
      </div>

      <h2 className="label-text text-ufc-gold mb-3">Performance Stats</h2>
      <div className="grid grid-cols-3 gap-3 mb-8">
        {stat("Sig Str/Min", fighter.sig_strikes_per_min)}
        {stat("Str Accuracy", fighter.striking_accuracy, "%")}
        {stat("Str Absorbed", fighter.strikes_absorbed_per_min)}
        {stat("TD Avg", fighter.takedown_avg)}
        {stat("TD Accuracy", fighter.takedown_accuracy, "%")}
        {stat("TD Defense", fighter.takedown_defense, "%")}
        {stat("Sub Avg", fighter.submission_avg)}
      </div>

      {recentFights.length > 0 && (
        <>
          <h2 className="label-text text-ufc-gold mb-3">Recent Fights</h2>
          <div className="space-y-2">
            {recentFights.map((f) => (
              <div key={f.id} className="card flex justify-between items-center">
                <div>
                  <p className="text-white text-sm font-bold">vs. {f.opponent_name}</p>
                  <p className="text-gray-500 text-xs">{f.weight_class}</p>
                </div>
                <div className="text-right">
                  <p className="text-gray-400 text-sm">{f.event_name}</p>
                  <p className="text-gray-600 text-xs">
                    {new Date(f.date).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
