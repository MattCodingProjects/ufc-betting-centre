"use client";

import { useEffect, useState } from "react";
import { eventDayState, parseEventDate } from "@/lib/dates";

interface Props {
  targetDate: string;
  size?: "sm" | "lg";
}

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export default function CountdownTimer({ targetDate, size = "sm" }: Props) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), MINUTE);
    return () => clearInterval(interval);
  }, []);

  const mainSize = size === "lg" ? "text-display-xl" : "text-[36px]";
  const unitSize = size === "lg" ? "text-display-md" : "text-[18px]";
  const stateSize = size === "lg" ? "text-display-lg" : "text-display-md";

  const start = parseEventDate(targetDate);
  if (!start) {
    return (
      <span className={`font-display text-ufc-gray-1 leading-[0.9] ${stateSize}`}>
        DATE TBA
      </span>
    );
  }

  const state = eventDayState(targetDate, now);
  if (state === "today") {
    return (
      <span className={`font-display text-ufc-red leading-[0.9] ${stateSize}`}>
        FIGHT NIGHT
      </span>
    );
  }
  if (state === "past") {
    return (
      <span className={`font-display text-ufc-gray-2 leading-[0.9] ${stateSize}`}>
        COMPLETED
      </span>
    );
  }

  const diff = start.getTime() - now;
  const days = Math.floor(diff / DAY);
  const hours = Math.floor((diff % DAY) / HOUR);

  return (
    <span
      className={`font-display text-white leading-[0.9] tracking-tighter ${mainSize}`}
    >
      {String(days).padStart(2, "0")}
      <span className={`text-ufc-gray-2 ${unitSize}`}>D</span>{" "}
      {String(hours).padStart(2, "0")}
      <span className={`text-ufc-gray-2 ${unitSize}`}>H</span>
    </span>
  );
}
