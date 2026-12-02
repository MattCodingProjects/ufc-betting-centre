"use client";

import { useEffect, useState } from "react";

interface Accuracy {
  accuracy: number | null;
  correct: number;
  total: number;
}

export default function PredictionAccuracy() {
  const [data, setData] = useState<Accuracy | null>(null);

  useEffect(() => {
    async function load() {
      try {
        const res = await fetch("/api/accuracy");
        if (!res.ok) return;
        setData(await res.json());
      } catch {
        // ignore
      }
    }
    load();
  }, []);

  if (!data) return null;

  const noData = data.accuracy === null;
  const accuracyColor = noData
    ? "text-ufc-gray-2"
    : data.accuracy! >= 60
      ? "text-ufc-teal"
      : data.accuracy! >= 45
        ? "text-ufc-gold"
        : "text-ufc-red";

  return (
    <div className="border-2 border-white bg-ufc-dark mb-6 grid grid-cols-1 sm:grid-cols-[1.4fr_1fr]">
      <div className="p-6 border-b-2 sm:border-b-0 sm:border-r-2 border-ufc-border-soft">
        <div className="font-mono text-label-sm text-ufc-gold">
          AI PREDICTION ACCURACY
        </div>
        <div
          className={`font-display text-[120px] leading-[0.85] tracking-tighter mt-1 ${accuracyColor}`}
        >
          {noData ? "—" : `${data.accuracy}`}
          {!noData && <span className="text-[56px]">%</span>}
        </div>
      </div>
      <div className="bg-ufc-darker p-6 flex flex-col justify-center">
        <div className="font-mono text-label-sm text-ufc-gray-2">
          FIGHTS RESOLVED
        </div>
        <div className="font-display text-[64px] text-white leading-[0.9] mt-1 tracking-tighter">
          {data.correct}
          <span className="text-ufc-gray-2 text-[36px]">/{data.total}</span>
        </div>
        <div className="font-mono text-label-sm text-ufc-gray-2 mt-2">
          {noData
            ? "AWAITING FIRST RESULTS"
            : `${data.correct} CORRECT · ${data.total - data.correct} MISSED`}
        </div>
      </div>
    </div>
  );
}
