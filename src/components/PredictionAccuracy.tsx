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
    <div className="border-2 border-white bg-ufc-dark mb-5 grid grid-cols-[1.4fr_1fr]">
      <div className="p-6 border-r-2 border-ufc-border-soft">
        <div className="font-mono text-[10px] text-ufc-gold tracking-[2px]">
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
        <div className="font-mono text-[10px] text-ufc-gray-2 tracking-[2px]">
          FIGHTS RESOLVED
        </div>
        <div className="font-display text-[64px] text-white leading-[0.9] mt-1 tracking-tighter">
          {data.correct}
          <span className="text-ufc-gray-2 text-[36px]">/{data.total}</span>
        </div>
        <div className="font-mono text-[10px] text-ufc-gray-2 tracking-[2px] mt-2">
          {noData
            ? "AWAITING FIRST RESULTS"
            : `${data.correct} CORRECT · ${data.total - data.correct} MISSED`}
        </div>
      </div>
    </div>
  );
}
