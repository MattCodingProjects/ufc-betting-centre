"use client";

import { useEffect, useState } from "react";

interface Props {
  targetDate: string;
  size?: "sm" | "lg";
}

export default function CountdownTimer({ targetDate, size = "sm" }: Props) {
  const [parts, setParts] = useState<{ d: number; h: number; live: boolean }>({
    d: 0,
    h: 0,
    live: false,
  });

  useEffect(() => {
    function update() {
      const diff = new Date(targetDate).getTime() - Date.now();
      if (diff <= 0) {
        setParts({ d: 0, h: 0, live: true });
        return;
      }
      const days = Math.floor(diff / (1000 * 60 * 60 * 24));
      const hours = Math.floor(
        (diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60)
      );
      setParts({ d: days, h: hours, live: false });
    }
    update();
    const interval = setInterval(update, 60000);
    return () => clearInterval(interval);
  }, [targetDate]);

  if (parts.live) {
    return (
      <span className="font-mono text-ufc-red text-xs tracking-[2px]">LIVE</span>
    );
  }

  const mainSize = size === "lg" ? "text-[64px]" : "text-[36px]";
  const unitSize = size === "lg" ? "text-[28px]" : "text-[18px]";

  return (
    <span
      className={`font-display text-white leading-[0.9] tracking-tighter ${mainSize}`}
    >
      {String(parts.d).padStart(2, "0")}
      <span className={`text-ufc-gray-2 ${unitSize}`}>D</span>{" "}
      {String(parts.h).padStart(2, "0")}
      <span className={`text-ufc-gray-2 ${unitSize}`}>H</span>
    </span>
  );
}
