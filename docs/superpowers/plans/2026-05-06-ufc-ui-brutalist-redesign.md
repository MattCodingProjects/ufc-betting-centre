# UFC Betting Centre — Brutalist UI Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the existing generic dark-dashboard UI with the brutalist editorial system specified in `docs/superpowers/specs/2026-05-06-ufc-ui-brutalist-redesign-design.md`, page by page.

**Architecture:** Foundation-first. Tailwind tokens + Google Fonts go in first, then shared components (FighterPhoto, SectionRule), then per-component rewrites driven by what each page needs. Pages get touched last so each rewrite is verifiable in isolation. No data, schema, route, or scraper changes — pure presentation.

**Tech Stack:** Next.js 16 (App Router) · React 19 · Tailwind 3.4 · TypeScript · Google Fonts (Anton, JetBrains Mono, Inter)

**Verification approach:** Each task ends with `npx tsc --noEmit` (catches TS/import errors) and a manual visual check at the relevant URL with `npm run dev` running. There is no test framework in this project — for a pure visual rewrite, adding one is YAGNI.

**Spec reference:** Open `docs/superpowers/specs/2026-05-06-ufc-ui-brutalist-redesign-design.md` in another window — every task references that spec's component patterns.

---

## Task 1: Extend Tailwind config — colors and font families

**Files:**
- Modify: `tailwind.config.ts`

- [ ] **Step 1: Replace the `extend` block**

Open `tailwind.config.ts` and replace the entire `theme.extend` block with:

```ts
extend: {
  colors: {
    ufc: {
      black: "#0a0a0a",
      dark: "#0d0d0d",
      darker: "#000000",
      border: "#333333",
      "border-soft": "#1f1f1f",
      red: "#e63946",
      gold: "#b8860b",
      teal: "#4ecdc4",
      "gray-1": "#888888",
      "gray-2": "#666666",
    },
  },
  fontFamily: {
    display: ["var(--font-anton)", "Impact", "sans-serif"],
    mono: ["var(--font-jetbrains-mono)", "ui-monospace", "monospace"],
    body: ["var(--font-inter)", "system-ui", "sans-serif"],
  },
},
```

- [ ] **Step 2: Typecheck**

Run: `npx tsc --noEmit`
Expected: No errors.

- [ ] **Step 3: Commit**

```bash
git add tailwind.config.ts
git commit -m "feat(ui): extend tailwind with brutalist color tokens and font families"
```

---

## Task 2: Load Google Fonts (Anton, JetBrains Mono, Inter) in root layout

**Files:**
- Modify: `src/app/layout.tsx`

- [ ] **Step 1: Replace file contents**

Replace `src/app/layout.tsx` entirely with:

```tsx
import type { Metadata } from "next";
import { Anton, JetBrains_Mono, Inter } from "next/font/google";
import "./globals.css";
import Navbar from "@/components/Navbar";

const anton = Anton({
  weight: "400",
  subsets: ["latin"],
  variable: "--font-anton",
});

const jetbrainsMono = JetBrains_Mono({
  weight: ["400", "700", "800"],
  subsets: ["latin"],
  variable: "--font-jetbrains-mono",
});

const inter = Inter({
  weight: ["400", "500", "700"],
  subsets: ["latin"],
  variable: "--font-inter",
});

export const metadata: Metadata = {
  title: "UFC Betting Centre",
  description: "UFC fight analysis and betting recommendations",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      className={`${anton.variable} ${jetbrainsMono.variable} ${inter.variable}`}
    >
      <body className="font-body bg-ufc-black text-white antialiased">
        <Navbar />
        <main className="max-w-6xl mx-auto px-7 py-7">{children}</main>
      </body>
    </html>
  );
}
```

- [ ] **Step 2: Typecheck**

Run: `npx tsc --noEmit`
Expected: No errors.

- [ ] **Step 3: Commit**

```bash
git add src/app/layout.tsx
git commit -m "feat(ui): load Anton, JetBrains Mono, Inter via next/font"
```

---

## Task 3: Rewrite globals.css with brutalist utility classes

**Files:**
- Modify: `src/app/globals.css`

- [ ] **Step 1: Replace file contents**

Replace `src/app/globals.css` entirely with:

```css
@tailwind base;
@tailwind components;
@tailwind utilities;

@layer base {
  body {
    @apply bg-ufc-black text-white antialiased;
  }
}

@layer components {
  /* Photo treatment — single source for fighter B&W */
  .bw-photo {
    filter: grayscale(1) contrast(1.4) brightness(0.95);
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: center top;
  }

  /* Mono label utility — uppercase, letter-spaced */
  .mono-label {
    @apply font-mono text-[10px] uppercase tracking-[2px] text-ufc-gray-2;
  }

  /* Section rule — title + colored line + meta. Modifier classes set the line color. */
  .section-rule {
    @apply flex items-center gap-3 mt-9 mb-4;
  }
  .section-rule-line {
    @apply flex-1 h-[2px] bg-ufc-red;
  }
  .section-rule-line-gold {
    @apply flex-1 h-[2px] bg-ufc-gold;
  }
  .section-rule-line-gray {
    @apply flex-1 h-[2px] bg-ufc-border;
  }

  /* Tale of the Tape stat row */
  .stat-row {
    @apply grid grid-cols-[1fr_80px_1fr] items-center py-2 border-b border-ufc-border-soft font-mono text-[13px];
  }
  .stat-row > .stat-a {
    @apply text-right text-white;
  }
  .stat-row > .stat-label {
    @apply text-center text-ufc-gray-2 text-[10px] tracking-[2px];
  }
  .stat-row > .stat-b {
    @apply text-left text-white;
  }
  .stat-row .winner {
    @apply text-ufc-teal font-bold;
  }
}
```

- [ ] **Step 2: Typecheck and lint**

Run: `npx tsc --noEmit`
Expected: No errors.

- [ ] **Step 3: Commit**

```bash
git add src/app/globals.css
git commit -m "feat(ui): replace globals.css with brutalist utility layer"
```

---

## Task 4: Create FighterPhoto shared component

**Files:**
- Create: `src/components/FighterPhoto.tsx`

- [ ] **Step 1: Write the component**

Create `src/components/FighterPhoto.tsx` with:

```tsx
interface Props {
  src: string | null;
  alt: string;
  className?: string;
}

export default function FighterPhoto({ src, alt, className }: Props) {
  if (!src) {
    return (
      <div
        className={`w-full h-full bg-ufc-darker flex items-center justify-center font-mono text-[10px] text-ufc-gray-2 tracking-[2px] ${className ?? ""}`}
      >
        NO PHOTO
      </div>
    );
  }
  return (
    <img
      src={src}
      alt={alt}
      className={`bw-photo ${className ?? ""}`}
    />
  );
}
```

- [ ] **Step 2: Typecheck**

Run: `npx tsc --noEmit`
Expected: No errors.

- [ ] **Step 3: Commit**

```bash
git add src/components/FighterPhoto.tsx
git commit -m "feat(ui): add FighterPhoto with B&W treatment"
```

---

## Task 5: Create SectionRule shared component

**Files:**
- Create: `src/components/SectionRule.tsx`

- [ ] **Step 1: Write the component**

Create `src/components/SectionRule.tsx` with:

```tsx
interface Props {
  title: string;
  meta?: string;
  color?: "red" | "gold" | "gray";
}

export default function SectionRule({ title, meta, color = "red" }: Props) {
  const lineClass =
    color === "gold"
      ? "section-rule-line-gold"
      : color === "gray"
        ? "section-rule-line-gray"
        : "section-rule-line";

  return (
    <div className="section-rule">
      <span className="font-display text-2xl text-white tracking-wider">
        {title}
      </span>
      <span className={lineClass} />
      {meta && (
        <span className="font-mono text-[10px] text-ufc-gray-2 tracking-[2px]">
          {meta}
        </span>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Typecheck**

Run: `npx tsc --noEmit`
Expected: No errors.

- [ ] **Step 3: Commit**

```bash
git add src/components/SectionRule.tsx
git commit -m "feat(ui): add SectionRule for page-section headings"
```

---

## Task 6: Rewrite Navbar in brutalist system

**Files:**
- Modify: `src/components/Navbar.tsx`

The new Navbar keeps the existing accuracy-fetch logic (it's correct) but reskins the layout per the spec: Anton wordmark with red bullet, mono nav links, mono `LAST SYNC` timestamp on the right. Active link gets a red 2px bottom border.

- [ ] **Step 1: Replace file contents**

Replace `src/components/Navbar.tsx` entirely with:

```tsx
"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

export default function Navbar() {
  const pathname = usePathname();
  const [accuracy, setAccuracy] = useState<{
    accuracy: number | null;
    correct: number;
    total: number;
  } | null>(null);
  const [now, setNow] = useState<string>("");

  useEffect(() => {
    async function load() {
      try {
        const res = await fetch("/api/accuracy");
        if (!res.ok) return;
        const data = await res.json();
        setAccuracy(data);
      } catch {
        // ignore
      }
    }
    load();
  }, []);

  useEffect(() => {
    function tick() {
      const d = new Date();
      const hh = String(d.getUTCHours()).padStart(2, "0");
      const mm = String(d.getUTCMinutes()).padStart(2, "0");
      setNow(`${hh}:${mm} GMT`);
    }
    tick();
    const id = setInterval(tick, 60000);
    return () => clearInterval(id);
  }, []);

  const isActive = (href: string) =>
    href === "/" ? pathname === "/" : pathname.startsWith(href);

  function navLinkClass(active: boolean) {
    return active
      ? "text-white border-b-2 border-ufc-red pb-[2px]"
      : "text-ufc-gray-2 hover:text-white transition-colors";
  }

  return (
    <nav className="border-b-2 border-white px-7 py-3.5 flex justify-between items-center">
      <div className="flex items-center gap-6">
        <Link
          href="/"
          className="font-display text-[22px] text-white tracking-wider"
        >
          UFC<span className="text-ufc-red">·</span>BC
        </Link>
        <div className="flex gap-5 font-mono text-[11px] tracking-[2px]">
          <Link href="/" className={navLinkClass(isActive("/") && pathname === "/")}>
            EVENTS
          </Link>
          <Link href="/critics" className={navLinkClass(isActive("/critics"))}>
            CRITICS
          </Link>
          <Link href="/fighters" className={navLinkClass(isActive("/fighters"))}>
            FIGHTERS
          </Link>
        </div>
        {accuracy && accuracy.accuracy !== null && (
          <span
            className="font-mono text-[10px] tracking-[2px] text-ufc-gray-2"
            title={`${accuracy.correct}/${accuracy.total} correct`}
          >
            ACC · {accuracy.accuracy}%
          </span>
        )}
      </div>
      <div className="font-mono text-[10px] text-ufc-gray-2">
        LAST SYNC · {now}
      </div>
    </nav>
  );
}
```

- [ ] **Step 2: Typecheck**

Run: `npx tsc --noEmit`
Expected: No errors.

- [ ] **Step 3: Visual check**

Run `npm run dev` (in a separate terminal). Visit `http://localhost:3000`.
Expected: top bar shows `UFC·BC` in display type with red bullet, three mono nav links (EVENTS active with red underline), `LAST SYNC · HH:MM GMT` on the right.

- [ ] **Step 4: Commit**

```bash
git add src/components/Navbar.tsx
git commit -m "feat(ui): rewrite Navbar in brutalist system"
```

---

## Task 7: Restyle CountdownTimer for Anton numerals + mono D/H labels

**Files:**
- Modify: `src/components/CountdownTimer.tsx`

The new component renders the count as Anton numerals with `D`/`H` mono labels. Variants control size (used inline on the events page header at small size, as a hero element on the next-event card at large size).

- [ ] **Step 1: Replace file contents**

Replace `src/components/CountdownTimer.tsx` entirely with:

```tsx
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
```

- [ ] **Step 2: Typecheck**

Run: `npx tsc --noEmit`
Expected: No errors.

- [ ] **Step 3: Commit**

```bash
git add src/components/CountdownTimer.tsx
git commit -m "feat(ui): restyle CountdownTimer for brutalist system"
```

---

## Task 8: Create EventHero component (next-event card)

**Files:**
- Create: `src/components/EventHero.tsx`

This is the big hero block on the events list for the next event. Per spec: 2px white border, three columns (info / two B&W fighter photos with VS badge / countdown panel).

- [ ] **Step 1: Write the component**

Create `src/components/EventHero.tsx` with:

```tsx
import Link from "next/link";
import CountdownTimer from "./CountdownTimer";
import FighterPhoto from "./FighterPhoto";

interface Props {
  id: number;
  name: string;
  date: string;
  venue: string;
  location: string;
  main_event: string | null;
  fight_count: number;
  fighter_a_photo?: string | null;
  fighter_b_photo?: string | null;
  fighter_a_name?: string | null;
  fighter_b_name?: string | null;
  ai_pick_count?: number;
  recommended_bet_count?: number;
}

export default function EventHero({
  id,
  name,
  date,
  venue,
  location,
  main_event,
  fight_count,
  fighter_a_photo = null,
  fighter_b_photo = null,
  fighter_a_name = null,
  fighter_b_name = null,
  ai_pick_count = 0,
  recommended_bet_count = 0,
}: Props) {
  const dateLabel = new Date(date)
    .toLocaleDateString("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
    })
    .toUpperCase();

  return (
    <Link href={`/events/${id}`}>
      <div className="border-2 border-white bg-ufc-dark mb-4 grid grid-cols-[1.4fr_1.4fr_1fr] hover:border-ufc-red transition-colors cursor-pointer">
        {/* Left: info */}
        <div className="p-6 border-r-2 border-ufc-border-soft">
          <div className="flex items-center gap-2.5">
            <span className="bg-ufc-red text-white px-2.5 py-[3px] font-mono text-[10px] font-bold tracking-[2px]">
              NEXT
            </span>
            <span className="font-mono text-[11px] text-ufc-gray-2">
              {dateLabel} · {(venue || location).toUpperCase()}
            </span>
          </div>
          <div className="font-display text-[54px] text-white leading-[0.95] mt-2.5 tracking-wider">
            {name}
          </div>
          {main_event && (
            <div className="font-body text-sm text-ufc-gray-1 mt-2 leading-relaxed">
              Main event —{" "}
              <span className="text-white font-bold">{main_event}</span>
            </div>
          )}
          <div className="flex flex-col gap-2 mt-4 font-mono text-[10px] text-ufc-gray-2 tracking-wider">
            <span>
              <span className="text-white font-bold">{fight_count}</span> FIGHTS
            </span>
            <span>
              <span className="text-ufc-teal font-bold">{ai_pick_count}</span>{" "}
              AI PICKS
            </span>
            <span>
              <span className="text-ufc-gold font-bold">
                {recommended_bet_count}
              </span>{" "}
              RECOMMENDED BETS
            </span>
          </div>
        </div>

        {/* Middle: fighter photos */}
        <div className="grid grid-cols-2 border-r-2 border-ufc-border-soft relative bg-ufc-darker">
          <div className="relative overflow-hidden h-full">
            <FighterPhoto src={fighter_a_photo} alt={fighter_a_name ?? "Fighter A"} />
            {fighter_a_name && (
              <div className="absolute bottom-2 left-2.5 font-display text-lg text-white leading-none drop-shadow-[0_1px_4px_#000]">
                {fighter_a_name.toUpperCase()}
              </div>
            )}
          </div>
          <div className="relative overflow-hidden h-full">
            <FighterPhoto src={fighter_b_photo} alt={fighter_b_name ?? "Fighter B"} />
            {fighter_b_name && (
              <div className="absolute bottom-2 right-2.5 font-display text-lg text-white leading-none drop-shadow-[0_1px_4px_#000]">
                {fighter_b_name.toUpperCase()}
              </div>
            )}
          </div>
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 bg-ufc-red text-white font-display text-3xl px-3 py-1 leading-none">
            VS
          </div>
        </div>

        {/* Right: countdown */}
        <div className="bg-ufc-darker p-6 flex flex-col justify-center">
          <div className="font-mono text-[10px] text-ufc-gold tracking-[2px]">
            COUNTDOWN
          </div>
          <div className="mt-1.5">
            <CountdownTimer targetDate={date} size="lg" />
          </div>
          <div className="font-mono text-[11px] text-ufc-gray-2 mt-2.5">
            → ENTER FIGHT CARD
          </div>
        </div>
      </div>
    </Link>
  );
}
```

- [ ] **Step 2: Typecheck**

Run: `npx tsc --noEmit`
Expected: No errors.

- [ ] **Step 3: Commit**

```bash
git add src/components/EventHero.tsx
git commit -m "feat(ui): add EventHero for next-event hero block"
```

---

## Task 9: Create EventRow component (subsequent events)

**Files:**
- Create: `src/components/EventRow.tsx`

Compact numbered row for non-next events on the events list.

- [ ] **Step 1: Write the component**

Create `src/components/EventRow.tsx` with:

```tsx
import Link from "next/link";

interface Props {
  index: number;
  id: number;
  name: string;
  date: string;
  venue: string;
  location: string;
  main_event: string | null;
  fight_count: number;
}

export default function EventRow({
  index,
  id,
  name,
  date,
  venue,
  location,
  main_event,
  fight_count,
}: Props) {
  const dateLabel = new Date(date)
    .toLocaleDateString("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
    })
    .toUpperCase();

  return (
    <Link href={`/events/${id}`}>
      <div className="border border-ufc-border bg-ufc-dark mb-1.5 px-6 py-4 grid grid-cols-[auto_1fr_auto_auto] items-center gap-6 hover:border-ufc-red transition-colors cursor-pointer">
        <span className="font-mono text-[10px] text-ufc-gray-2">
          {String(index).padStart(2, "0")}
        </span>
        <div>
          <div className="font-display text-2xl text-white leading-none tracking-wide">
            {name}
          </div>
          {main_event && (
            <div className="font-body text-xs text-ufc-gray-1 mt-1">
              {main_event} · {venue || location}
            </div>
          )}
        </div>
        <div className="font-mono text-[11px] text-ufc-gray-2 text-right leading-tight">
          {dateLabel}
          <br />
          <span className="text-ufc-gray-1">{fight_count} FIGHTS</span>
        </div>
        <span className="text-ufc-red font-display text-2xl">→</span>
      </div>
    </Link>
  );
}
```

- [ ] **Step 2: Typecheck**

Run: `npx tsc --noEmit`
Expected: No errors.

- [ ] **Step 3: Commit**

```bash
git add src/components/EventRow.tsx
git commit -m "feat(ui): add EventRow compact event listing"
```

---

## Task 10: Update events list page; remove old EventCard

**Files:**
- Modify: `src/app/page.tsx`
- Delete: `src/components/EventCard.tsx`

The page already has correct data flow. Only the layout/JSX is being rewritten. The progress UI for refresh stays — restyled with brutalist tokens.

- [ ] **Step 1: Replace file contents**

Replace `src/app/page.tsx` entirely with:

```tsx
"use client";

import { useEffect, useState } from "react";
import EventHero from "@/components/EventHero";
import EventRow from "@/components/EventRow";

interface EventData {
  id: number;
  name: string;
  date: string;
  venue: string;
  location: string;
  main_event: string | null;
  fight_count: number;
}

interface RefreshProgress {
  step: number;
  total: number;
  name: string;
  completedSteps: string[];
  status: "idle" | "running" | "done" | "error";
  message: string | null;
}

const STEP_NAMES = [
  "Scraping events",
  "Scraping fighter stats",
  "Fetching social posts",
  "Generating AI analysis",
];

export default function EventsPage() {
  const [events, setEvents] = useState<EventData[]>([]);
  const [progress, setProgress] = useState<RefreshProgress>({
    step: 0,
    total: 4,
    name: "",
    completedSteps: [],
    status: "idle",
    message: null,
  });

  async function loadEvents() {
    try {
      const res = await fetch("/api/events");
      if (!res.ok) {
        console.error("loadEvents: API returned", res.status);
        return;
      }
      const text = await res.text();
      if (!text) return;
      setEvents(JSON.parse(text));
    } catch (err) {
      console.error("loadEvents failed:", err);
    }
  }

  async function handleRefresh() {
    setProgress({
      step: 0,
      total: 4,
      name: "Starting...",
      completedSteps: [],
      status: "running",
      message: null,
    });

    try {
      const res = await fetch("/api/refresh", { method: "POST" });
      const reader = res.body?.getReader();
      if (!reader) return;

      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n\n");
        buffer = lines.pop() || "";

        for (const line of lines) {
          const dataLine = line.replace(/^data: /, "");
          if (!dataLine) continue;

          try {
            const data = JSON.parse(dataLine);

            if (data.type === "progress") {
              setProgress((prev) => ({
                ...prev,
                step: data.step,
                name: data.name,
              }));
            } else if (data.type === "step_complete") {
              setProgress((prev) => ({
                ...prev,
                completedSteps: [
                  ...prev.completedSteps,
                  `${data.name}: ${data.status === "success" ? "done" : "failed"}`,
                ],
              }));
            } else if (data.type === "done") {
              const msg =
                data.status === "complete"
                  ? "All data updated successfully!"
                  : `Partial update. Some steps failed.`;
              setProgress((prev) => ({
                ...prev,
                step: prev.total,
                name: "",
                status: "done",
                message: msg,
              }));
              await loadEvents();
              setTimeout(
                () =>
                  setProgress((prev) => ({
                    ...prev,
                    status: "idle",
                    message: null,
                    completedSteps: [],
                  })),
                4000
              );
            }
          } catch {
            // skip malformed lines
          }
        }
      }
    } catch {
      setProgress((prev) => ({
        ...prev,
        status: "error",
        message: "Refresh failed. Check console for errors.",
      }));
      setTimeout(
        () =>
          setProgress((prev) => ({
            ...prev,
            status: "idle",
            message: null,
            completedSteps: [],
          })),
        5000
      );
    }
  }

  useEffect(() => {
    loadEvents();
  }, []);

  const isRunning = progress.status === "running";
  const progressPercent = isRunning
    ? (progress.completedSteps.length / progress.total) * 100
    : progress.status === "done"
      ? 100
      : 0;

  const [nextEvent, ...restEvents] = events;

  return (
    <div>
      {/* Page header */}
      <div className="flex justify-between items-end border-b border-ufc-border pb-3.5 mb-6">
        <div>
          <div className="font-mono text-[10px] text-ufc-gray-2 tracking-[2px]">
            [ INDEX ]
          </div>
          <h1 className="font-display text-5xl text-white leading-[0.95] tracking-wide mt-1">
            UPCOMING EVENTS
          </h1>
        </div>
        <button
          onClick={handleRefresh}
          disabled={isRunning}
          className="bg-ufc-red text-white px-5 py-3 font-mono text-[11px] font-bold tracking-[2px] disabled:opacity-50 hover:bg-red-700 transition-colors"
        >
          {isRunning ? "REFRESHING..." : "REFRESH DATA →"}
        </button>
      </div>

      {/* Refresh progress panel */}
      {(isRunning ||
        progress.status === "done" ||
        progress.status === "error") && (
        <div className="border border-ufc-border bg-ufc-dark p-4 mb-6">
          <div className="w-full bg-ufc-darker h-2 mb-3 overflow-hidden">
            <div
              className={`h-full transition-all duration-500 ease-out ${
                progress.status === "error"
                  ? "bg-ufc-red"
                  : progress.status === "done"
                    ? "bg-ufc-teal"
                    : "bg-ufc-gold"
              }`}
              style={{ width: `${progressPercent}%` }}
            />
          </div>
          <div className="space-y-1">
            {STEP_NAMES.map((name, i) => {
              const completed = progress.completedSteps.some((s) =>
                s.startsWith(name)
              );
              const failed = progress.completedSteps.some(
                (s) => s.startsWith(name) && s.includes("failed")
              );
              const isCurrent =
                isRunning && progress.step === i + 1 && !completed;
              return (
                <div
                  key={name}
                  className="flex items-center gap-2 font-mono text-[11px]"
                >
                  {completed ? (
                    <span className={failed ? "text-ufc-red" : "text-ufc-teal"}>
                      {failed ? "✗" : "✓"}
                    </span>
                  ) : isCurrent ? (
                    <span className="text-ufc-gold animate-pulse">●</span>
                  ) : (
                    <span className="text-ufc-gray-2">○</span>
                  )}
                  <span
                    className={
                      completed
                        ? failed
                          ? "text-ufc-red"
                          : "text-ufc-gray-1"
                        : isCurrent
                          ? "text-white"
                          : "text-ufc-gray-2"
                    }
                  >
                    {name.toUpperCase()}
                  </span>
                </div>
              );
            })}
          </div>
          {progress.message && (
            <p
              className={`font-mono text-[11px] mt-3 ${
                progress.status === "error" ? "text-ufc-red" : "text-ufc-teal"
              }`}
            >
              {progress.message.toUpperCase()}
            </p>
          )}
        </div>
      )}

      {events.length === 0 && !isRunning ? (
        <div className="text-center text-ufc-gray-2 py-16 font-mono">
          <p className="text-base">NO EVENTS LOADED YET.</p>
          <p className="text-xs mt-2">
            HIT REFRESH DATA TO SCRAPE THE LATEST UFC EVENTS.
          </p>
        </div>
      ) : (
        <>
          {nextEvent && <EventHero {...nextEvent} />}
          {restEvents.map((event, i) => (
            <EventRow key={event.id} index={i + 2} {...event} />
          ))}
        </>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Delete the old EventCard**

```bash
git rm src/components/EventCard.tsx
```

- [ ] **Step 3: Typecheck**

Run: `npx tsc --noEmit`
Expected: No errors.

- [ ] **Step 4: Visual check**

With `npm run dev` running, visit `http://localhost:3000`.
Expected: page header `[ INDEX ] UPCOMING EVENTS` with red `REFRESH DATA →` button. First event renders as the hero (3-column with photo middle and countdown right). Subsequent events render as compact numbered rows starting at 02.

- [ ] **Step 5: Commit**

```bash
git add src/app/page.tsx src/components/EventCard.tsx
git commit -m "feat(ui): rewrite events list page with EventHero/EventRow"
```

(`git rm` already staged EventCard.tsx as a deletion — the `git add` here just makes sure both are in the same commit.)

---

## Task 11: Rewrite FightRow with full and compact variants

**Files:**
- Modify: `src/components/FightRow.tsx`

Spec calls for two variants — `full` (used in main card and on fight detail page) and `compact` (used in prelims). Same component, prop-controlled.

- [ ] **Step 1: Replace file contents**

Replace `src/components/FightRow.tsx` entirely with:

```tsx
import Link from "next/link";

interface Props {
  id: number;
  eventId: number;
  index?: number;
  contextLabel?: string;
  fighterAName: string;
  fighterARecord: string;
  fighterAProbability: number | null;
  fighterBName: string;
  fighterBRecord: string;
  fighterBProbability: number | null;
  weightClass: string;
  recommendedBetPick?: string | null;
  recommendedBetConfidence?: number | null;
  variant?: "full" | "compact";
}

export default function FightRow({
  id,
  eventId,
  index,
  contextLabel,
  fighterAName,
  fighterARecord,
  fighterAProbability,
  fighterBName,
  fighterBRecord,
  fighterBProbability,
  weightClass,
  recommendedBetPick = null,
  recommendedBetConfidence = null,
  variant = "full",
}: Props) {
  const probA = fighterAProbability
    ? Math.round(fighterAProbability * 100)
    : null;
  const probB = fighterBProbability
    ? Math.round(fighterBProbability * 100)
    : null;
  const aFavored = probA !== null && probB !== null ? probA >= probB : null;

  if (variant === "compact") {
    const showProb = aFavored === null ? null : aFavored ? probA : probB;
    return (
      <Link href={`/events/${eventId}/fights/${id}`}>
        <div className="border border-ufc-border bg-ufc-dark mb-1.5 px-5 py-3.5 grid grid-cols-[auto_1fr_auto_auto_auto] items-center gap-4 hover:border-ufc-red transition-colors cursor-pointer">
          {index !== undefined && (
            <span className="font-mono text-[10px] text-ufc-gray-2">
              {String(index).padStart(2, "0")}
            </span>
          )}
          <div className="flex items-center gap-3">
            <span
              className={`font-display text-lg leading-none ${aFavored ? "text-white" : "text-ufc-gray-1"}`}
            >
              {fighterAName.toUpperCase()}
            </span>
            <span className="font-mono text-[10px] text-ufc-red">VS</span>
            <span
              className={`font-display text-lg leading-none ${aFavored === false ? "text-white" : "text-ufc-gray-1"}`}
            >
              {fighterBName.toUpperCase()}
            </span>
          </div>
          <span className="font-mono text-[10px] text-ufc-gray-2">
            {weightClass.toUpperCase()}
          </span>
          {showProb !== null ? (
            <span className="font-display text-[22px] text-ufc-teal leading-none">
              {showProb}%
            </span>
          ) : (
            <span className="font-mono text-[10px] text-ufc-gray-2">—</span>
          )}
          <span className="text-ufc-red font-display text-lg">→</span>
        </div>
      </Link>
    );
  }

  return (
    <Link href={`/events/${eventId}/fights/${id}`}>
      <div className="border-2 border-white bg-ufc-dark mb-2.5 hover:border-ufc-red transition-colors cursor-pointer">
        <div className="grid grid-cols-[1fr_auto_1fr] items-stretch">
          <div className="p-5 border-r-2 border-ufc-border-soft">
            <div className="font-mono text-[10px] text-ufc-gray-2 tracking-wider">
              {contextLabel
                ? `${contextLabel.toUpperCase()}  ·  ${weightClass.toUpperCase()}`
                : weightClass.toUpperCase()}
            </div>
            <div className="font-display text-3xl text-white leading-[0.95] mt-1.5">
              {fighterAName.toUpperCase()}
            </div>
            <div className="font-mono text-[10px] text-ufc-gray-1 mt-0.5">
              {fighterARecord}
            </div>
            {probA !== null ? (
              <div
                className={`font-display text-[78px] leading-[0.9] mt-3.5 tracking-tighter ${aFavored ? "text-ufc-teal" : "text-ufc-gray-1"}`}
              >
                {probA}
                <span className="text-4xl">%</span>
              </div>
            ) : (
              <div className="font-mono text-[10px] text-ufc-gray-2 mt-3.5">
                NO PREDICTION
              </div>
            )}
          </div>
          <div className="flex items-center justify-center px-3.5 bg-ufc-darker">
            <div className="text-ufc-red font-display text-2xl">VS</div>
          </div>
          <div className="p-5 text-right">
            <div className="font-mono text-[10px] text-ufc-gray-2 tracking-wider">
              &nbsp;
            </div>
            <div className="font-display text-3xl text-white leading-[0.95] mt-1.5">
              {fighterBName.toUpperCase()}
            </div>
            <div className="font-mono text-[10px] text-ufc-gray-1 mt-0.5">
              {fighterBRecord}
            </div>
            {probB !== null ? (
              <div
                className={`font-display text-[78px] leading-[0.9] mt-3.5 tracking-tighter ${aFavored === false ? "text-ufc-teal" : "text-ufc-gray-1"}`}
              >
                {probB}
                <span className="text-4xl">%</span>
              </div>
            ) : (
              <div className="font-mono text-[10px] text-ufc-gray-2 mt-3.5">
                NO PREDICTION
              </div>
            )}
          </div>
        </div>
        {recommendedBetPick && (
          <div className="border-t-2 border-ufc-border-soft px-5 py-3 flex justify-between items-center bg-[#0f0f0f]">
            <div>
              <div className="font-mono text-[9px] text-ufc-gold tracking-[2px]">
                RECOMMENDED BET
              </div>
              <div className="font-display text-lg text-white mt-0.5">
                {recommendedBetPick.toUpperCase()}
              </div>
            </div>
            <div className="flex items-center gap-3.5">
              {recommendedBetConfidence !== null &&
                recommendedBetConfidence !== undefined && (
                  <div className="font-mono text-2xl text-ufc-teal font-extrabold">
                    {Math.round(recommendedBetConfidence * 100)}%
                  </div>
                )}
              <div className="text-ufc-red font-display text-2xl">→</div>
            </div>
          </div>
        )}
      </div>
    </Link>
  );
}
```

- [ ] **Step 2: Typecheck**

Run: `npx tsc --noEmit`
Expected: No errors.

- [ ] **Step 3: Commit**

```bash
git add src/components/FightRow.tsx
git commit -m "feat(ui): rewrite FightRow with full and compact variants"
```

---

## Task 12: Update fight card page to use new FightRow + SectionRule

**Files:**
- Modify: `src/app/events/[eventId]/page.tsx`

The page's data flow is unchanged. Only the layout is being redone.

- [ ] **Step 1: Replace file contents**

Replace `src/app/events/[eventId]/page.tsx` entirely with:

```tsx
"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import FightRow from "@/components/FightRow";
import SectionRule from "@/components/SectionRule";
import CountdownTimer from "@/components/CountdownTimer";

interface FightData {
  id: number;
  fighter_a_name: string;
  fighter_a_wins: number;
  fighter_a_losses: number;
  fighter_a_draws: number;
  fighter_a_probability: number | null;
  fighter_b_name: string;
  fighter_b_wins: number;
  fighter_b_losses: number;
  fighter_b_draws: number;
  fighter_b_probability: number | null;
  weight_class: string;
  card_position: string;
  bout_order?: number;
}

interface EventData {
  id: number;
  name: string;
  date: string;
  venue: string;
  location: string;
}

export default function FightCardPage() {
  const params = useParams();
  const eventId = Number(params.eventId);
  const [event, setEvent] = useState<EventData | null>(null);
  const [fights, setFights] = useState<FightData[]>([]);

  useEffect(() => {
    async function load() {
      const res = await fetch(`/api/events/${eventId}`);
      const data = await res.json();
      setEvent(data.event);
      setFights(data.fights);
    }
    load();
  }, [eventId]);

  if (!event) {
    return (
      <div className="text-ufc-gray-2 text-center py-16 font-mono text-xs">
        LOADING...
      </div>
    );
  }

  const mainCard = fights.filter((f) => f.card_position === "main");
  const prelims = fights.filter((f) => f.card_position === "prelim");

  function formatRecord(w: number, l: number, d: number) {
    return `${w}-${l}-${d}`;
  }

  function contextFor(card: FightData[], i: number, position: string) {
    if (position !== "main") return undefined;
    if (i === 0) return "MAIN EVENT";
    if (i === 1) return "CO-MAIN";
    return undefined;
  }

  const dateLabel = new Date(event.date)
    .toLocaleDateString("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
    })
    .toUpperCase();

  return (
    <div>
      <Link
        href="/"
        className="font-mono text-[11px] text-ufc-gray-2 tracking-[2px] hover:text-white transition-colors"
      >
        ← EVENTS / {event.name.toUpperCase()}
      </Link>

      <div className="grid grid-cols-[1fr_auto] gap-6 items-end border-b border-ufc-border pt-3.5 pb-6 mb-7">
        <div>
          <div className="font-mono text-[10px] text-ufc-gold tracking-[2px]">
            {dateLabel} ·{" "}
            {(event.venue || event.location).toUpperCase()}
          </div>
          <div className="font-display text-6xl text-white leading-[0.95] mt-1.5 tracking-wide">
            {event.name}
          </div>
        </div>
        <div className="text-right">
          <div className="font-mono text-[10px] text-ufc-gray-2">COUNTDOWN</div>
          <div className="mt-1">
            <CountdownTimer targetDate={event.date} />
          </div>
        </div>
      </div>

      {mainCard.length > 0 && (
        <>
          <SectionRule
            title="MAIN CARD"
            color="red"
            meta={`${mainCard.length} FIGHTS`}
          />
          {mainCard.map((f, i) => (
            <FightRow
              key={f.id}
              id={f.id}
              eventId={eventId}
              contextLabel={contextFor(mainCard, i, "main")}
              fighterAName={f.fighter_a_name}
              fighterARecord={formatRecord(
                f.fighter_a_wins,
                f.fighter_a_losses,
                f.fighter_a_draws
              )}
              fighterAProbability={f.fighter_a_probability}
              fighterBName={f.fighter_b_name}
              fighterBRecord={formatRecord(
                f.fighter_b_wins,
                f.fighter_b_losses,
                f.fighter_b_draws
              )}
              fighterBProbability={f.fighter_b_probability}
              weightClass={f.weight_class}
              variant="full"
            />
          ))}
        </>
      )}

      {prelims.length > 0 && (
        <>
          <SectionRule
            title="PRELIMS"
            color="gray"
            meta={`${prelims.length} FIGHTS`}
          />
          {prelims.map((f, i) => (
            <FightRow
              key={f.id}
              id={f.id}
              eventId={eventId}
              index={mainCard.length + i + 1}
              fighterAName={f.fighter_a_name}
              fighterARecord={formatRecord(
                f.fighter_a_wins,
                f.fighter_a_losses,
                f.fighter_a_draws
              )}
              fighterAProbability={f.fighter_a_probability}
              fighterBName={f.fighter_b_name}
              fighterBRecord={formatRecord(
                f.fighter_b_wins,
                f.fighter_b_losses,
                f.fighter_b_draws
              )}
              fighterBProbability={f.fighter_b_probability}
              weightClass={f.weight_class}
              variant="compact"
            />
          ))}
        </>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Typecheck**

Run: `npx tsc --noEmit`
Expected: No errors.

- [ ] **Step 3: Visual check**

With `npm run dev` running, click into an event from the events list.
Expected: breadcrumb mono link, big Anton event name with date label and countdown to the right. Main card section with red rule and full-variant fight rows. Prelims with gray rule and compact rows.

- [ ] **Step 4: Commit**

```bash
git add src/app/events/[eventId]/page.tsx
git commit -m "feat(ui): rewrite fight card page in brutalist system"
```

---

## Task 13: Rewrite FighterHead2Head as the brutalist HeadToHead

**Files:**
- Modify: `src/components/FighterHead2Head.tsx`

Per spec: 2px white border, two-column grid each containing 200px square photo + name/record/90px probability. VS bar across the bottom.

- [ ] **Step 1: Replace file contents**

Replace `src/components/FighterHead2Head.tsx` entirely with:

```tsx
import Link from "next/link";
import FighterPhoto from "./FighterPhoto";

interface FighterSummary {
  id: number;
  name: string;
  record_wins: number;
  record_losses: number;
  record_draws: number;
  photo_url: string | null;
  nickname?: string | null;
}

interface Props {
  fighterA: FighterSummary;
  fighterB: FighterSummary;
  probabilityA: number | null;
  probabilityB: number | null;
  contextLabelA?: string;
  contextLabelB?: string;
}

export default function FighterHead2Head({
  fighterA,
  fighterB,
  probabilityA,
  probabilityB,
  contextLabelA = "FIGHTER A",
  contextLabelB = "FIGHTER B",
}: Props) {
  const probA = probabilityA ? Math.round(probabilityA * 100) : null;
  const probB = probabilityB ? Math.round(probabilityB * 100) : null;
  const aFavored = probA !== null && probB !== null ? probA >= probB : null;

  function record(f: FighterSummary) {
    return `${f.record_wins}-${f.record_losses}-${f.record_draws}`;
  }

  return (
    <div className="border-2 border-white bg-ufc-dark">
      <div className="grid grid-cols-2">
        {/* Fighter A */}
        <div className="grid grid-cols-[200px_1fr] border-r-2 border-ufc-border-soft">
          <div className="bg-ufc-darker h-[240px] overflow-hidden">
            <FighterPhoto src={fighterA.photo_url} alt={fighterA.name} />
          </div>
          <div className="p-5">
            <div className="font-mono text-[10px] text-ufc-gray-2 tracking-wider">
              {contextLabelA.toUpperCase()}
            </div>
            <Link href={`/fighters/${fighterA.id}`}>
              <div className="font-display text-[38px] text-white leading-[0.95] mt-1.5 hover:text-ufc-gold transition-colors">
                {fighterA.name.toUpperCase()}
              </div>
            </Link>
            <div className="font-mono text-[11px] text-ufc-gray-1 mt-0.5">
              {record(fighterA)}
              {fighterA.nickname && ` · ${fighterA.nickname.toUpperCase()}`}
            </div>
            {probA !== null ? (
              <>
                <div
                  className={`font-display text-[90px] leading-[0.85] mt-3.5 tracking-tighter ${aFavored ? "text-ufc-teal" : "text-ufc-gray-1"}`}
                >
                  {probA}
                  <span className="text-[42px]">%</span>
                </div>
                <div className="font-mono text-[10px] text-ufc-gray-2 mt-1.5 tracking-wider">
                  AI WIN PROBABILITY
                </div>
              </>
            ) : (
              <div className="font-mono text-[10px] text-ufc-gray-2 mt-3.5 tracking-wider">
                NO PREDICTION
              </div>
            )}
          </div>
        </div>

        {/* Fighter B */}
        <div className="grid grid-cols-[1fr_200px]">
          <div className="p-5 text-right">
            <div className="font-mono text-[10px] text-ufc-gray-2 tracking-wider">
              {contextLabelB.toUpperCase()}
            </div>
            <Link href={`/fighters/${fighterB.id}`}>
              <div className="font-display text-[38px] text-white leading-[0.95] mt-1.5 hover:text-ufc-gold transition-colors">
                {fighterB.name.toUpperCase()}
              </div>
            </Link>
            <div className="font-mono text-[11px] text-ufc-gray-1 mt-0.5">
              {record(fighterB)}
              {fighterB.nickname && ` · ${fighterB.nickname.toUpperCase()}`}
            </div>
            {probB !== null ? (
              <>
                <div
                  className={`font-display text-[90px] leading-[0.85] mt-3.5 tracking-tighter ${aFavored === false ? "text-ufc-teal" : "text-ufc-gray-1"}`}
                >
                  {probB}
                  <span className="text-[42px]">%</span>
                </div>
                <div className="font-mono text-[10px] text-ufc-gray-2 mt-1.5 tracking-wider">
                  AI WIN PROBABILITY
                </div>
              </>
            ) : (
              <div className="font-mono text-[10px] text-ufc-gray-2 mt-3.5 tracking-wider">
                NO PREDICTION
              </div>
            )}
          </div>
          <div className="bg-ufc-darker h-[240px] overflow-hidden">
            <FighterPhoto src={fighterB.photo_url} alt={fighterB.name} />
          </div>
        </div>
      </div>
      <div className="border-t-2 border-ufc-border-soft bg-ufc-darker py-2 text-center font-display text-2xl text-ufc-red tracking-[4px]">
        VS
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Typecheck**

Run: `npx tsc --noEmit`
Expected: No errors.

- [ ] **Step 3: Commit**

```bash
git add src/components/FighterHead2Head.tsx
git commit -m "feat(ui): rewrite FighterHead2Head as brutalist hero block"
```

---

## Task 14: Rewrite AIPrediction component

**Files:**
- Modify: `src/components/AIPrediction.tsx`

Per spec: pick callout (teal-bordered, Anton fighter name + method) on the left, Inter prose on the right. Section rule is rendered by the page, not the component.

- [ ] **Step 1: Replace file contents**

Replace `src/components/AIPrediction.tsx` entirely with:

```tsx
interface Props {
  reasoning: string | null;
  confidence: number | null;
  pickedFighterName: string | null;
  methodOfVictory?: string | null;
}

export default function AIPrediction({
  reasoning,
  confidence,
  pickedFighterName,
  methodOfVictory = null,
}: Props) {
  if (!reasoning) {
    return (
      <p className="font-mono text-xs text-ufc-gray-2">
        AI ANALYSIS NOT YET GENERATED. HIT REFRESH DATA ON THE EVENTS PAGE.
      </p>
    );
  }

  return (
    <div className="grid grid-cols-[auto_1fr] gap-6 items-start">
      {pickedFighterName && (
        <div className="border-2 border-ufc-teal p-4 text-center min-w-[180px]">
          <div className="font-mono text-[10px] text-ufc-teal tracking-[2px]">
            PICK
          </div>
          <div className="font-display text-3xl text-white leading-none mt-1">
            {pickedFighterName.toUpperCase()}
          </div>
          {methodOfVictory && (
            <div className="font-mono text-[11px] text-ufc-gray-1 mt-1.5">
              {methodOfVictory.toUpperCase()}
            </div>
          )}
          {confidence !== null && (
            <div className="font-mono text-[11px] text-ufc-gray-2 mt-1.5">
              {Math.round(confidence * 100)}% CONFIDENCE
            </div>
          )}
        </div>
      )}
      <p className="font-body text-sm text-ufc-gray-1 leading-relaxed whitespace-pre-line">
        {reasoning}
      </p>
    </div>
  );
}
```

- [ ] **Step 2: Typecheck**

Run: `npx tsc --noEmit`
Expected: No errors.

- [ ] **Step 3: Commit**

```bash
git add src/components/AIPrediction.tsx
git commit -m "feat(ui): rewrite AIPrediction with teal pick callout"
```

---

## Task 15: Rewrite RecommendedBet as a grid of cards

**Files:**
- Modify: `src/components/RecommendedBet.tsx`

The component renders a 3-column grid of bet cards. Primary (first) bet gets the gold border treatment; secondaries get gray.

- [ ] **Step 1: Replace file contents**

Replace `src/components/RecommendedBet.tsx` entirely with:

```tsx
interface Bet {
  id: number;
  bet_type: string;
  pick: string;
  reasoning: string;
  confidence: number;
}

interface Props {
  bets: Bet[];
}

const BET_TYPE_LABELS: Record<string, string> = {
  moneyline: "MONEYLINE",
  method: "METHOD",
  rounds: "ROUNDS",
  parlay: "PARLAY",
};

export default function RecommendedBet({ bets }: Props) {
  if (bets.length === 0) {
    return (
      <p className="font-mono text-xs text-ufc-gray-2">
        NO BET RECOMMENDATIONS YET.
      </p>
    );
  }

  return (
    <div className="grid grid-cols-3 gap-2.5">
      {bets.map((bet, i) => {
        const primary = i === 0;
        return (
          <div
            key={bet.id}
            className={
              primary
                ? "border border-ufc-gold p-3.5 bg-[#0f0d05]"
                : "border border-ufc-border p-3.5"
            }
          >
            <div
              className={`font-mono text-[9px] tracking-[2px] ${primary ? "text-ufc-gold" : "text-ufc-gray-2"}`}
            >
              {primary ? "PRIMARY · " : ""}
              {BET_TYPE_LABELS[bet.bet_type] || bet.bet_type.toUpperCase()}
            </div>
            <div className="font-display text-[22px] text-white mt-1 leading-none">
              {bet.pick.toUpperCase()}
            </div>
            <p className="font-body text-[11px] text-ufc-gray-1 mt-1.5 leading-relaxed">
              {bet.reasoning}
            </p>
            <div className="font-mono text-lg text-ufc-teal font-extrabold mt-2.5">
              {Math.round(bet.confidence * 100)}%
            </div>
          </div>
        );
      })}
    </div>
  );
}
```

- [ ] **Step 2: Typecheck**

Run: `npx tsc --noEmit`
Expected: No errors.

- [ ] **Step 3: Commit**

```bash
git add src/components/RecommendedBet.tsx
git commit -m "feat(ui): rewrite RecommendedBet as 3-column bet grid"
```

---

## Task 16: Rewrite CriticPicks as brutalist table

**Files:**
- Modify: `src/components/CriticPicks.tsx`

Per spec: rows of 1px gray dividers, three columns — Anton critic name, Inter italic pull-quote, mono pick. Pick color = teal if matches AI pick, red otherwise.

- [ ] **Step 1: Replace file contents**

Replace `src/components/CriticPicks.tsx` entirely with:

```tsx
interface CriticPick {
  source_name: string;
  picked_fighter_id: number;
  confidence: number;
  reasoning: string | null;
}

interface Props {
  picks: CriticPick[];
  fighterAId: number;
  fighterAName: string;
  fighterBName: string;
  aiPickedFighterId?: number | null;
}

export default function CriticPicks({
  picks,
  fighterAId,
  fighterAName,
  fighterBName,
  aiPickedFighterId = null,
}: Props) {
  if (picks.length === 0) {
    return (
      <p className="font-mono text-xs text-ufc-gray-2">
        NO CRITIC PICKS AVAILABLE YET.
      </p>
    );
  }

  return (
    <div className="border border-ufc-border bg-ufc-dark">
      {picks.map((pick, i) => {
        const pickedAName = pick.picked_fighter_id === fighterAId;
        const matchesAI =
          aiPickedFighterId !== null &&
          pick.picked_fighter_id === aiPickedFighterId;
        const pickColor = matchesAI ? "text-ufc-teal" : "text-ufc-red";
        return (
          <div
            key={`${pick.source_name}-${i}`}
            className="grid grid-cols-[140px_1fr_100px] items-center px-4 py-3 border-b border-ufc-border-soft last:border-b-0"
          >
            <div className="font-display text-sm text-white tracking-wider">
              {pick.source_name.toUpperCase()}
            </div>
            <div className="font-body italic text-[13px] text-ufc-gray-1">
              {pick.reasoning ? `"${pick.reasoning}"` : ""}
            </div>
            <div
              className={`font-mono text-[11px] text-right ${pickColor} font-bold`}
            >
              {(pickedAName ? fighterAName : fighterBName).toUpperCase()}
            </div>
          </div>
        );
      })}
    </div>
  );
}
```

- [ ] **Step 2: Typecheck**

Run: `npx tsc --noEmit`
Expected: No errors.

- [ ] **Step 3: Commit**

```bash
git add src/components/CriticPicks.tsx
git commit -m "feat(ui): rewrite CriticPicks as brutalist table"
```

---

## Task 17: Rewrite TaleOfTheTape with winning-stat highlight

**Files:**
- Modify: `src/components/TaleOfTheTape.tsx`

Per spec: three-column data table; the better stat per row turns teal and bold. Stat-comparison logic: numeric stats compare directly; for `takedown_defense` higher is better (same as offense); height/reach also higher-is-better.

- [ ] **Step 1: Replace file contents**

Replace `src/components/TaleOfTheTape.tsx` entirely with:

```tsx
interface FighterStats {
  name: string;
  height: string | null;
  reach: string | null;
  stance: string | null;
  sig_strikes_per_min: number | null;
  striking_accuracy: number | null;
  strikes_absorbed_per_min: number | null;
  takedown_avg: number | null;
  takedown_accuracy: number | null;
  takedown_defense: number | null;
  submission_avg: number | null;
}

interface Props {
  fighterA: FighterStats;
  fighterB: FighterStats;
}

type Direction = "higher" | "lower" | "none";

function parseNumeric(value: string | number | null): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return value;
  // Handle strings like "6'2"" or "75"" — extract first number
  const match = String(value).match(/-?\d+(\.\d+)?/);
  return match ? Number(match[0]) : null;
}

function StatRow({
  label,
  valA,
  valB,
  suffix,
  direction = "higher",
}: {
  label: string;
  valA: string | number | null;
  valB: string | number | null;
  suffix?: string;
  direction?: Direction;
}) {
  const numA = parseNumeric(valA);
  const numB = parseNumeric(valB);
  const displayA = valA !== null ? `${valA}${suffix ?? ""}` : "—";
  const displayB = valB !== null ? `${valB}${suffix ?? ""}` : "—";

  let aWinner = false;
  let bWinner = false;
  if (direction !== "none" && numA !== null && numB !== null && numA !== numB) {
    if (direction === "higher") {
      aWinner = numA > numB;
      bWinner = numB > numA;
    } else {
      aWinner = numA < numB;
      bWinner = numB < numA;
    }
  }

  return (
    <div className="stat-row">
      <span className={`stat-a ${aWinner ? "winner" : ""}`}>{displayA}</span>
      <span className="stat-label">{label}</span>
      <span className={`stat-b ${bWinner ? "winner" : ""}`}>{displayB}</span>
    </div>
  );
}

export default function TaleOfTheTape({ fighterA, fighterB }: Props) {
  return (
    <div className="border border-ufc-border bg-ufc-dark px-6 py-4">
      <div className="stat-row !border-b-2 !border-ufc-border pb-2.5 mb-1.5">
        <span className="stat-a font-display text-lg tracking-wider">
          {fighterA.name.toUpperCase()}
        </span>
        <span className="stat-label">STAT</span>
        <span className="stat-b font-display text-lg tracking-wider">
          {fighterB.name.toUpperCase()}
        </span>
      </div>
      <StatRow
        label="HEIGHT"
        valA={fighterA.height}
        valB={fighterB.height}
        direction="higher"
      />
      <StatRow
        label="REACH"
        valA={fighterA.reach}
        valB={fighterB.reach}
        direction="higher"
      />
      <StatRow
        label="STANCE"
        valA={fighterA.stance}
        valB={fighterB.stance}
        direction="none"
      />
      <StatRow
        label="SIG STR / MIN"
        valA={fighterA.sig_strikes_per_min}
        valB={fighterB.sig_strikes_per_min}
        direction="higher"
      />
      <StatRow
        label="STRIKING ACC"
        valA={fighterA.striking_accuracy}
        valB={fighterB.striking_accuracy}
        suffix="%"
        direction="higher"
      />
      <StatRow
        label="STR ABSORBED"
        valA={fighterA.strikes_absorbed_per_min}
        valB={fighterB.strikes_absorbed_per_min}
        direction="lower"
      />
      <StatRow
        label="TD AVG / 15"
        valA={fighterA.takedown_avg}
        valB={fighterB.takedown_avg}
        direction="higher"
      />
      <StatRow
        label="TD ACCURACY"
        valA={fighterA.takedown_accuracy}
        valB={fighterB.takedown_accuracy}
        suffix="%"
        direction="higher"
      />
      <StatRow
        label="TD DEFENSE"
        valA={fighterA.takedown_defense}
        valB={fighterB.takedown_defense}
        suffix="%"
        direction="higher"
      />
      <StatRow
        label="SUB AVG / 15"
        valA={fighterA.submission_avg}
        valB={fighterB.submission_avg}
        direction="higher"
      />
    </div>
  );
}
```

- [ ] **Step 2: Typecheck**

Run: `npx tsc --noEmit`
Expected: No errors.

- [ ] **Step 3: Commit**

```bash
git add src/components/TaleOfTheTape.tsx
git commit -m "feat(ui): rewrite TaleOfTheTape with winning-stat highlight"
```

---

## Task 18: Rewrite SocialFeed as two-column post grid

**Files:**
- Modify: `src/components/SocialFeed.tsx`

Per spec: two-column grid of post cards. Each card shows mono header (handle + platform + age) and Inter body.

- [ ] **Step 1: Replace file contents**

Replace `src/components/SocialFeed.tsx` entirely with:

```tsx
interface Post {
  id: number;
  platform: "x" | "reddit";
  author: string;
  content: string;
  url: string;
  posted_at: string;
}

interface Props {
  posts: Post[];
}

function timeAgo(dateStr: string) {
  const diff = Date.now() - new Date(dateStr).getTime();
  const hours = Math.floor(diff / (1000 * 60 * 60));
  if (hours < 1) return "JUST NOW";
  if (hours < 24) return `${hours}H AGO`;
  return `${Math.floor(hours / 24)}D AGO`;
}

export default function SocialFeed({ posts }: Props) {
  if (posts.length === 0) {
    return (
      <p className="font-mono text-xs text-ufc-gray-2">
        NO SOCIAL POSTS FETCHED YET.
      </p>
    );
  }

  return (
    <div className="grid grid-cols-2 gap-2.5">
      {posts.map((post) => {
        const handle =
          post.platform === "x" ? `@${post.author}` : `r/${post.author}`;
        const platformLabel = post.platform === "x" ? "X" : "REDDIT";
        return (
          <a
            key={post.id}
            href={post.url}
            target="_blank"
            rel="noopener noreferrer"
            className="block border border-ufc-border bg-ufc-dark p-3.5 hover:border-ufc-red transition-colors"
          >
            <div className="flex justify-between font-mono text-[10px] tracking-wider">
              <span className="text-white">{handle}</span>
              <span className="text-ufc-gray-2">
                {platformLabel} · {timeAgo(post.posted_at)}
              </span>
            </div>
            <p className="font-body text-[13px] text-ufc-gray-1 mt-2 leading-relaxed">
              {post.content}
            </p>
          </a>
        );
      })}
    </div>
  );
}
```

- [ ] **Step 2: Typecheck**

Run: `npx tsc --noEmit`
Expected: No errors.

- [ ] **Step 3: Commit**

```bash
git add src/components/SocialFeed.tsx
git commit -m "feat(ui): rewrite SocialFeed as two-column post grid"
```

---

## Task 19: Update fight detail page with section rules

**Files:**
- Modify: `src/app/events/[eventId]/fights/[fightId]/page.tsx`

Page wires the rewritten components together with `<SectionRule />` headers between sections.

- [ ] **Step 1: Replace file contents**

Replace `src/app/events/[eventId]/fights/[fightId]/page.tsx` entirely with:

```tsx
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
```

- [ ] **Step 2: Typecheck**

Run: `npx tsc --noEmit`
Expected: No errors.

- [ ] **Step 3: Visual check**

With `npm run dev` running, click into a fight from a fight card.
Expected: breadcrumb at top; HeadToHead block with photos and 90px probabilities; sectioned content with mono section rules separating AI Prediction, Recommended Bets, Critic Picks, Tale of the Tape, Social Feed.

- [ ] **Step 4: Commit**

```bash
git add src/app/events/[eventId]/fights/[fightId]/page.tsx
git commit -m "feat(ui): rewrite fight detail page with section rules"
```

---

## Task 20: Final pass — full-page visual review

**Files:** None (verification only)

- [ ] **Step 1: Build the project**

Run: `npm run build`
Expected: build succeeds with no type errors.

- [ ] **Step 2: Verify all three pages**

With `npm run dev` running:
- Visit `http://localhost:3000` — events list. Confirm hero block + compact rows. Refresh button works (or shows progress UI).
- Click into the next event — fight card page. Confirm date label + Anton title + countdown header, MAIN CARD section with full rows, PRELIMS section with compact rows.
- Click into a fight — fight detail. Confirm head-to-head with photos, then six sectioned panels.

- [ ] **Step 3: Spec acceptance criteria**

Open `docs/superpowers/specs/2026-05-06-ufc-ui-brutalist-redesign-design.md` and walk the four acceptance criteria:
- All three pages render in the brutalist system (no leftover rounded cards / generic gray fills)
- Fighter photos are B&W on every surface
- Win probabilities are the largest text on every screen they appear on
- Pages don't read as a generic dashboard template

- [ ] **Step 4: Cleanup commit (if needed)**

If the build pass and visual review surfaced any small fixes, commit them now:

```bash
git add -A
git commit -m "chore(ui): final cleanup after brutalist redesign"
```

---

## Done

Brutalist redesign applied to all three primary pages. Fighter Profile and Critics Hub pages are documented as out-of-scope in the spec — apply patterns to those later as separate work.
