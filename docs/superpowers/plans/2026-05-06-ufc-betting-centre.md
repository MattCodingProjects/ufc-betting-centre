# UFC Betting Centre Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a desktop-first UFC fight analysis and betting recommendation app that scrapes fighter data, generates AI predictions via Claude API, aggregates critic picks, and surfaces social media discourse from X and Reddit.

**Architecture:** Next.js App Router handles frontend pages and API routes. Python scripts handle web scraping (BeautifulSoup/requests) and are invoked from Next.js API routes via child_process. SQLite (better-sqlite3) stores all data locally. Claude API generates fight analysis, win probabilities, and betting recommendations.

**Tech Stack:** Next.js 14+, React, TypeScript, Tailwind CSS, better-sqlite3, Python 3 (BeautifulSoup, requests, praw), Claude API (@anthropic-ai/sdk)

---

## File Map

### Next.js App
- `package.json` — project dependencies
- `tsconfig.json` — TypeScript config
- `next.config.ts` — Next.js config
- `tailwind.config.ts` — Tailwind with UFC theme colors
- `postcss.config.mjs` — PostCSS for Tailwind
- `src/app/globals.css` — Tailwind directives + UFC theme custom styles
- `src/app/layout.tsx` — Root layout with Navbar, dark background
- `src/app/page.tsx` — Events List (landing page)
- `src/app/events/[eventId]/page.tsx` — Fight Card for a specific event
- `src/app/events/[eventId]/fights/[fightId]/page.tsx` — Fight Detail
- `src/app/fighters/[fighterId]/page.tsx` — Fighter Profile
- `src/app/critics/page.tsx` — Critics Hub matrix
- `src/app/api/refresh/route.ts` — Trigger scrape + AI analysis
- `src/app/api/events/route.ts` — GET events
- `src/app/api/events/[eventId]/route.ts` — GET single event with fights
- `src/app/api/events/[eventId]/fights/[fightId]/route.ts` — GET fight detail
- `src/app/api/fighters/[fighterId]/route.ts` — GET fighter profile
- `src/app/api/predictions/[eventId]/route.ts` — GET predictions for event
- `src/lib/db.ts` — SQLite connection, query helpers, schema init
- `src/lib/types.ts` — TypeScript interfaces for all data models
- `src/components/Navbar.tsx` — Top nav bar with UFC branding
- `src/components/EventCard.tsx` — Event card for events list
- `src/components/CountdownTimer.tsx` — Countdown to event date
- `src/components/FightRow.tsx` — Fight row on fight card page
- `src/components/FighterHead2Head.tsx` — Head-to-head display on fight detail
- `src/components/AIPrediction.tsx` — AI analysis card
- `src/components/RecommendedBet.tsx` — Recommended bet card
- `src/components/CriticPicks.tsx` — Critic picks card
- `src/components/TaleOfTheTape.tsx` — Tale of the tape comparison
- `src/components/SocialFeed.tsx` — Social feed card (X + Reddit)

### Database
- `database/schema.sql` — Full SQLite schema
- `database/` — directory for ufc.db (created at runtime)

### Python Scrapers
- `scraper/requirements.txt` — Python dependencies
- `scraper/scrape_events.py` — Scrape UFC.com for events and fight cards
- `scraper/scrape_fighters.py` — Scrape Sherdog/Tapology for fighter stats
- `scraper/scrape_social.py` — Fetch posts from X and Reddit
- `scraper/analyze.py` — Claude API calls for AI predictions and bet recommendations
- `scraper/config.py` — Shared config (DB path, critic list, scraping delays)

---

## Task 1: Project Scaffolding & Configuration

**Files:**
- Create: `package.json`
- Create: `tsconfig.json`
- Create: `next.config.ts`
- Create: `tailwind.config.ts`
- Create: `postcss.config.mjs`
- Create: `src/app/globals.css`
- Create: `.gitignore`

- [ ] **Step 1: Initialize Next.js project**

Run:
```bash
npx create-next-app@latest . --typescript --tailwind --eslint --app --src-dir --no-import-alias --use-npm
```

Expected: Project scaffolded with `src/app` directory structure.

- [ ] **Step 2: Install additional dependencies**

Run:
```bash
npm install better-sqlite3 @anthropic-ai/sdk
npm install -D @types/better-sqlite3
```

- [ ] **Step 3: Configure Tailwind with UFC theme colors**

Replace the content of `tailwind.config.ts`:

```typescript
import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        ufc: {
          black: "#111111",
          dark: "#1a1a1a",
          border: "#333333",
          red: "#e63946",
          gold: "#b8860b",
          teal: "#4ecdc4",
        },
      },
      fontFamily: {
        heading: ["var(--font-inter)", "system-ui", "sans-serif"],
      },
    },
  },
  plugins: [],
};
export default config;
```

- [ ] **Step 4: Set up global styles**

Replace the content of `src/app/globals.css`:

```css
@tailwind base;
@tailwind components;
@tailwind utilities;

@layer base {
  body {
    @apply bg-ufc-black text-gray-200 antialiased;
  }
}

@layer components {
  .card {
    @apply bg-ufc-dark border border-ufc-border rounded-lg p-4;
  }

  .card-section {
    @apply bg-ufc-dark rounded-lg p-4 border-l-4;
  }

  .label-text {
    @apply text-xs font-bold uppercase tracking-widest;
  }

  .vs-badge {
    @apply text-ufc-red font-black text-lg;
  }

  .probability-positive {
    @apply text-ufc-teal font-bold;
  }

  .probability-negative {
    @apply text-ufc-red font-bold;
  }
}
```

- [ ] **Step 5: Update .gitignore**

Append to `.gitignore`:

```
database/*.db
scraper/__pycache__/
scraper/venv/
.superpowers/
.env.local
```

- [ ] **Step 6: Verify dev server starts**

Run:
```bash
npm run dev
```

Expected: Server starts on `http://localhost:3000` with no errors.

- [ ] **Step 7: Commit**

```bash
git init
git add .
git commit -m "chore: scaffold Next.js project with Tailwind UFC theme"
```

---

## Task 2: TypeScript Interfaces & Database Schema

**Files:**
- Create: `src/lib/types.ts`
- Create: `database/schema.sql`
- Create: `src/lib/db.ts`

- [ ] **Step 1: Define TypeScript interfaces**

Create `src/lib/types.ts`:

```typescript
export interface Event {
  id: number;
  name: string;
  date: string;
  venue: string;
  location: string;
  card_status: string;
  created_at: string;
  updated_at: string;
}

export interface Fighter {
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
  created_at: string;
  updated_at: string;
}

export interface Fight {
  id: number;
  event_id: number;
  fighter_a_id: number;
  fighter_b_id: number;
  weight_class: string;
  card_position: "main" | "prelim";
  bout_order: number;
  created_at: string;
  updated_at: string;
}

export interface FightWithFighters extends Fight {
  fighter_a: Fighter;
  fighter_b: Fighter;
  prediction?: Prediction;
  recommended_bets?: RecommendedBet[];
}

export interface Prediction {
  id: number;
  fight_id: number;
  source_type: "ai" | "critic";
  source_name: string;
  picked_fighter_id: number;
  confidence: number;
  method_of_victory: string | null;
  reasoning: string | null;
  created_at: string;
}

export interface RecommendedBet {
  id: number;
  fight_id: number;
  bet_type: "moneyline" | "method" | "rounds" | "parlay";
  pick: string;
  reasoning: string;
  confidence: number;
  created_at: string;
}

export interface SocialPost {
  id: number;
  fight_id: number;
  platform: "x" | "reddit";
  author: string;
  content: string;
  url: string;
  posted_at: string;
  fetched_at: string;
}
```

- [ ] **Step 2: Create SQL schema**

Create `database/schema.sql`:

```sql
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  date TEXT NOT NULL,
  venue TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  card_status TEXT NOT NULL DEFAULT 'upcoming',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS fighters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  nickname TEXT,
  record_wins INTEGER NOT NULL DEFAULT 0,
  record_losses INTEGER NOT NULL DEFAULT 0,
  record_draws INTEGER NOT NULL DEFAULT 0,
  height TEXT,
  reach TEXT,
  stance TEXT,
  weight_class TEXT,
  dob TEXT,
  team TEXT,
  sig_strikes_per_min REAL,
  striking_accuracy REAL,
  strikes_absorbed_per_min REAL,
  takedown_avg REAL,
  takedown_accuracy REAL,
  takedown_defense REAL,
  submission_avg REAL,
  photo_url TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS fights (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL REFERENCES events(id),
  fighter_a_id INTEGER NOT NULL REFERENCES fighters(id),
  fighter_b_id INTEGER NOT NULL REFERENCES fighters(id),
  weight_class TEXT NOT NULL DEFAULT '',
  card_position TEXT NOT NULL DEFAULT 'main',
  bout_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS predictions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  fight_id INTEGER NOT NULL REFERENCES fights(id),
  source_type TEXT NOT NULL CHECK(source_type IN ('ai', 'critic')),
  source_name TEXT NOT NULL,
  picked_fighter_id INTEGER NOT NULL REFERENCES fighters(id),
  confidence REAL NOT NULL DEFAULT 0.5,
  method_of_victory TEXT,
  reasoning TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS recommended_bets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  fight_id INTEGER NOT NULL REFERENCES fights(id),
  bet_type TEXT NOT NULL CHECK(bet_type IN ('moneyline', 'method', 'rounds', 'parlay')),
  pick TEXT NOT NULL,
  reasoning TEXT NOT NULL,
  confidence REAL NOT NULL DEFAULT 0.5,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS social_posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  fight_id INTEGER NOT NULL REFERENCES fights(id),
  platform TEXT NOT NULL CHECK(platform IN ('x', 'reddit')),
  author TEXT NOT NULL,
  content TEXT NOT NULL,
  url TEXT NOT NULL,
  posted_at TEXT NOT NULL,
  fetched_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_fights_event ON fights(event_id);
CREATE INDEX IF NOT EXISTS idx_predictions_fight ON predictions(fight_id);
CREATE INDEX IF NOT EXISTS idx_recommended_bets_fight ON recommended_bets(fight_id);
CREATE INDEX IF NOT EXISTS idx_social_posts_fight ON social_posts(fight_id);
```

- [ ] **Step 3: Create database connection module**

Create `src/lib/db.ts`:

```typescript
import Database from "better-sqlite3";
import path from "path";
import fs from "fs";

const DB_PATH = path.join(process.cwd(), "database", "ufc.db");
const SCHEMA_PATH = path.join(process.cwd(), "database", "schema.sql");

let db: Database.Database | null = null;

export function getDb(): Database.Database {
  if (!db) {
    const dir = path.dirname(DB_PATH);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    db = new Database(DB_PATH);
    db.pragma("journal_mode = WAL");
    db.pragma("foreign_keys = ON");

    const schema = fs.readFileSync(SCHEMA_PATH, "utf-8");
    db.exec(schema);
  }
  return db;
}
```

- [ ] **Step 4: Verify database initializes**

Create a quick test by starting the dev server and hitting an API route (built in next task). For now, verify no TypeScript errors:

Run:
```bash
npx tsc --noEmit
```

Expected: No errors.

- [ ] **Step 5: Commit**

```bash
git add src/lib/types.ts src/lib/db.ts database/schema.sql
git commit -m "feat: add TypeScript interfaces, SQLite schema, and db module"
```

---

## Task 3: Root Layout & Navbar Component

**Files:**
- Create: `src/components/Navbar.tsx`
- Modify: `src/app/layout.tsx`

- [ ] **Step 1: Create Navbar component**

Create `src/components/Navbar.tsx`:

```tsx
import Link from "next/link";

export default function Navbar() {
  return (
    <nav className="bg-ufc-dark border-b-2 border-ufc-gold px-6 py-3 flex items-center gap-8">
      <Link href="/" className="text-ufc-red font-black text-xl tracking-widest">
        UFC BETTING CENTRE
      </Link>
      <Link
        href="/"
        className="text-gray-400 hover:text-white font-semibold transition-colors"
      >
        Events
      </Link>
      <Link
        href="/critics"
        className="text-gray-400 hover:text-white font-semibold transition-colors"
      >
        Critics Hub
      </Link>
    </nav>
  );
}
```

- [ ] **Step 2: Update root layout**

Replace `src/app/layout.tsx`:

```tsx
import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import Navbar from "@/components/Navbar";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });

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
    <html lang="en" className={inter.variable}>
      <body className="font-heading">
        <Navbar />
        <main className="max-w-6xl mx-auto px-6 py-8">{children}</main>
      </body>
    </html>
  );
}
```

- [ ] **Step 3: Verify layout renders**

Run:
```bash
npm run dev
```

Open `http://localhost:3000`. Expected: Dark background with gold-bordered navbar showing "UFC BETTING CENTRE" in red, and "Events" + "Critics Hub" links.

- [ ] **Step 4: Commit**

```bash
git add src/components/Navbar.tsx src/app/layout.tsx
git commit -m "feat: add Navbar component and root layout with UFC theme"
```

---

## Task 4: Events List Page (Landing Page)

**Files:**
- Create: `src/components/EventCard.tsx`
- Create: `src/components/CountdownTimer.tsx`
- Create: `src/app/api/events/route.ts`
- Modify: `src/app/page.tsx`

- [ ] **Step 1: Create the events API route**

Create `src/app/api/events/route.ts`:

```typescript
import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";

export async function GET() {
  const db = getDb();

  const events = db
    .prepare(
      `SELECT e.*,
        (SELECT COUNT(*) FROM fights WHERE event_id = e.id) as fight_count,
        (SELECT fa.name || ' vs. ' || fb.name
         FROM fights f
         JOIN fighters fa ON f.fighter_a_id = fa.id
         JOIN fighters fb ON f.fighter_b_id = fb.id
         WHERE f.event_id = e.id
         ORDER BY f.bout_order DESC
         LIMIT 1) as main_event
       FROM events e
       WHERE e.date >= date('now', '-1 day')
       ORDER BY e.date ASC`
    )
    .all();

  return NextResponse.json(events);
}
```

- [ ] **Step 2: Create CountdownTimer component**

Create `src/components/CountdownTimer.tsx`:

```tsx
"use client";

import { useEffect, useState } from "react";

export default function CountdownTimer({ targetDate }: { targetDate: string }) {
  const [timeLeft, setTimeLeft] = useState("");

  useEffect(() => {
    function update() {
      const diff = new Date(targetDate).getTime() - Date.now();
      if (diff <= 0) {
        setTimeLeft("LIVE");
        return;
      }
      const days = Math.floor(diff / (1000 * 60 * 60 * 24));
      const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
      const mins = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));

      if (days > 0) {
        setTimeLeft(`${days}d ${hours}h ${mins}m`);
      } else {
        setTimeLeft(`${hours}h ${mins}m`);
      }
    }
    update();
    const interval = setInterval(update, 60000);
    return () => clearInterval(interval);
  }, [targetDate]);

  return <span className="text-gray-500 text-sm">{timeLeft}</span>;
}
```

- [ ] **Step 3: Create EventCard component**

Create `src/components/EventCard.tsx`:

```tsx
import Link from "next/link";
import CountdownTimer from "./CountdownTimer";

interface EventCardProps {
  id: number;
  name: string;
  date: string;
  venue: string;
  location: string;
  main_event: string | null;
  fight_count: number;
  isNext: boolean;
}

export default function EventCard({
  id,
  name,
  date,
  venue,
  location,
  main_event,
  fight_count,
  isNext,
}: EventCardProps) {
  const formattedDate = new Date(date).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });

  return (
    <Link href={`/events/${id}`}>
      <div
        className={`card cursor-pointer hover:border-ufc-red/50 transition-colors ${
          isNext ? "border-ufc-red border-2" : ""
        }`}
      >
        <div className="flex justify-between items-center">
          <div>
            <h3
              className={`font-black text-lg ${
                isNext ? "text-ufc-red" : "text-white"
              }`}
            >
              {name}
            </h3>
            <p className={`text-sm ${isNext ? "text-ufc-gold" : "text-gray-500"}`}>
              {formattedDate} &bull; {venue || location}
            </p>
            {main_event && (
              <p className="text-white text-sm mt-1">Main: {main_event}</p>
            )}
          </div>
          <div className="text-right">
            <CountdownTimer targetDate={date} />
            {fight_count > 0 && (
              <p className="text-ufc-teal text-xs mt-1">{fight_count} fights</p>
            )}
            <span className="text-ufc-red text-xl mt-2 block">&rarr;</span>
          </div>
        </div>
      </div>
    </Link>
  );
}
```

- [ ] **Step 4: Build the Events List page**

Replace `src/app/page.tsx`:

```tsx
"use client";

import { useEffect, useState } from "react";
import EventCard from "@/components/EventCard";

interface EventData {
  id: number;
  name: string;
  date: string;
  venue: string;
  location: string;
  main_event: string | null;
  fight_count: number;
}

export default function EventsPage() {
  const [events, setEvents] = useState<EventData[]>([]);
  const [refreshing, setRefreshing] = useState(false);

  async function loadEvents() {
    const res = await fetch("/api/events");
    const data = await res.json();
    setEvents(data);
  }

  async function handleRefresh() {
    setRefreshing(true);
    try {
      await fetch("/api/refresh", { method: "POST" });
      await loadEvents();
    } finally {
      setRefreshing(false);
    }
  }

  useEffect(() => {
    loadEvents();
  }, []);

  return (
    <div>
      <div className="flex justify-between items-center mb-6">
        <h1 className="label-text text-ufc-gold text-base">Upcoming Events</h1>
        <button
          onClick={handleRefresh}
          disabled={refreshing}
          className="bg-ufc-red hover:bg-red-700 text-white font-bold px-4 py-2 rounded text-sm transition-colors disabled:opacity-50"
        >
          {refreshing ? "Refreshing..." : "Refresh Data"}
        </button>
      </div>

      {events.length === 0 ? (
        <div className="text-center text-gray-500 py-16">
          <p className="text-lg">No events loaded yet.</p>
          <p className="text-sm mt-2">Hit &quot;Refresh Data&quot; to scrape the latest UFC events.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {events.map((event, i) => (
            <EventCard key={event.id} {...event} isNext={i === 0} />
          ))}
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 5: Verify page renders**

Run:
```bash
npm run dev
```

Open `http://localhost:3000`. Expected: "Upcoming Events" heading with "Refresh Data" button. Empty state message shown since no data yet.

- [ ] **Step 6: Commit**

```bash
git add src/app/page.tsx src/app/api/events/route.ts src/components/EventCard.tsx src/components/CountdownTimer.tsx
git commit -m "feat: add Events List landing page with EventCard and CountdownTimer"
```

---

## Task 5: Fight Card Page

**Files:**
- Create: `src/components/FightRow.tsx`
- Create: `src/app/events/[eventId]/page.tsx`
- Create: `src/app/api/events/[eventId]/route.ts`

- [ ] **Step 1: Create the single event API route**

Create `src/app/api/events/[eventId]/route.ts`:

```typescript
import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ eventId: string }> }
) {
  const { eventId } = await params;
  const db = getDb();

  const event = db.prepare("SELECT * FROM events WHERE id = ?").get(eventId);
  if (!event) {
    return NextResponse.json({ error: "Event not found" }, { status: 404 });
  }

  const fights = db
    .prepare(
      `SELECT f.*,
        fa.name as fighter_a_name, fa.record_wins as fighter_a_wins,
        fa.record_losses as fighter_a_losses, fa.record_draws as fighter_a_draws,
        fa.photo_url as fighter_a_photo,
        fb.name as fighter_b_name, fb.record_wins as fighter_b_wins,
        fb.record_losses as fighter_b_losses, fb.record_draws as fighter_b_draws,
        fb.photo_url as fighter_b_photo,
        (SELECT confidence FROM predictions WHERE fight_id = f.id AND source_type = 'ai' AND picked_fighter_id = f.fighter_a_id LIMIT 1) as fighter_a_probability,
        (SELECT confidence FROM predictions WHERE fight_id = f.id AND source_type = 'ai' AND picked_fighter_id = f.fighter_b_id LIMIT 1) as fighter_b_probability
       FROM fights f
       JOIN fighters fa ON f.fighter_a_id = fa.id
       JOIN fighters fb ON f.fighter_b_id = fb.id
       WHERE f.event_id = ?
       ORDER BY f.bout_order DESC`
    )
    .all(eventId);

  return NextResponse.json({ event, fights });
}
```

- [ ] **Step 2: Create FightRow component**

Create `src/components/FightRow.tsx`:

```tsx
import Link from "next/link";

interface FightRowProps {
  id: number;
  eventId: number;
  fighterAName: string;
  fighterARecord: string;
  fighterAProbability: number | null;
  fighterBName: string;
  fighterBRecord: string;
  fighterBProbability: number | null;
  weightClass: string;
}

export default function FightRow({
  id,
  eventId,
  fighterAName,
  fighterARecord,
  fighterAProbability,
  fighterBName,
  fighterBRecord,
  fighterBProbability,
  weightClass,
}: FightRowProps) {
  const probA = fighterAProbability ? Math.round(fighterAProbability * 100) : null;
  const probB = fighterBProbability ? Math.round(fighterBProbability * 100) : null;
  const aFavored = probA && probB ? probA >= probB : null;

  return (
    <Link href={`/events/${eventId}/fights/${id}`}>
      <div className="card cursor-pointer hover:border-ufc-red/50 transition-colors flex items-center justify-between">
        <div className="flex-1 text-center">
          <p className="font-bold text-white text-sm">{fighterAName}</p>
          <p className="text-gray-500 text-xs">{fighterARecord}</p>
          {probA !== null && (
            <p className={`font-bold text-lg ${aFavored ? "probability-positive" : "probability-negative"}`}>
              {probA}%
            </p>
          )}
        </div>
        <div className="px-4">
          <span className="vs-badge">VS</span>
          {weightClass && (
            <p className="text-gray-600 text-xs text-center mt-1">{weightClass}</p>
          )}
        </div>
        <div className="flex-1 text-center">
          <p className="font-bold text-white text-sm">{fighterBName}</p>
          <p className="text-gray-500 text-xs">{fighterBRecord}</p>
          {probB !== null && (
            <p className={`font-bold text-lg ${!aFavored ? "probability-positive" : "probability-negative"}`}>
              {probB}%
            </p>
          )}
        </div>
        <span className="text-gray-600 text-xl ml-4">&rarr;</span>
      </div>
    </Link>
  );
}
```

- [ ] **Step 3: Create Fight Card page**

Create `src/app/events/[eventId]/page.tsx`:

```tsx
"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import FightRow from "@/components/FightRow";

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

  if (!event) return <div className="text-gray-500 text-center py-16">Loading...</div>;

  const mainCard = fights.filter((f) => f.card_position === "main");
  const prelims = fights.filter((f) => f.card_position === "prelim");

  function formatRecord(w: number, l: number, d: number) {
    return `${w}-${l}-${d}`;
  }

  return (
    <div>
      <Link href="/" className="text-gray-500 hover:text-white text-sm transition-colors">
        &larr; Back to Events
      </Link>

      <div className="text-center mt-4 mb-8">
        <h1 className="text-ufc-red font-black text-2xl">{event.name}</h1>
        <p className="text-ufc-gold text-sm">
          {new Date(event.date).toLocaleDateString("en-US", {
            weekday: "long",
            month: "long",
            day: "numeric",
            year: "numeric",
          })}{" "}
          &bull; {event.venue || event.location}
        </p>
      </div>

      {mainCard.length > 0 && (
        <>
          <h2 className="label-text text-ufc-red mb-3 border-b border-ufc-border pb-2">
            Main Card
          </h2>
          <div className="space-y-3 mb-8">
            {mainCard.map((f) => (
              <FightRow
                key={f.id}
                id={f.id}
                eventId={eventId}
                fighterAName={f.fighter_a_name}
                fighterARecord={formatRecord(f.fighter_a_wins, f.fighter_a_losses, f.fighter_a_draws)}
                fighterAProbability={f.fighter_a_probability}
                fighterBName={f.fighter_b_name}
                fighterBRecord={formatRecord(f.fighter_b_wins, f.fighter_b_losses, f.fighter_b_draws)}
                fighterBProbability={f.fighter_b_probability}
                weightClass={f.weight_class}
              />
            ))}
          </div>
        </>
      )}

      {prelims.length > 0 && (
        <>
          <h2 className="label-text text-gray-500 mb-3 border-b border-ufc-border pb-2">
            Prelims
          </h2>
          <div className="space-y-3">
            {prelims.map((f) => (
              <FightRow
                key={f.id}
                id={f.id}
                eventId={eventId}
                fighterAName={f.fighter_a_name}
                fighterARecord={formatRecord(f.fighter_a_wins, f.fighter_a_losses, f.fighter_a_draws)}
                fighterAProbability={f.fighter_a_probability}
                fighterBName={f.fighter_b_name}
                fighterBRecord={formatRecord(f.fighter_b_wins, f.fighter_b_losses, f.fighter_b_draws)}
                fighterBProbability={f.fighter_b_probability}
                weightClass={f.weight_class}
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
```

- [ ] **Step 4: Verify page renders**

Run: `npm run dev`, navigate to `http://localhost:3000/events/1`. Expected: "Back to Events" link, loading state, then event header (will be empty/404 until data is scraped — that's expected).

- [ ] **Step 5: Commit**

```bash
git add src/app/events/ src/app/api/events/ src/components/FightRow.tsx
git commit -m "feat: add Fight Card page with FightRow component and event API"
```

---

## Task 6: Fight Detail Page

**Files:**
- Create: `src/components/FighterHead2Head.tsx`
- Create: `src/components/AIPrediction.tsx`
- Create: `src/components/RecommendedBet.tsx`
- Create: `src/components/CriticPicks.tsx`
- Create: `src/components/TaleOfTheTape.tsx`
- Create: `src/components/SocialFeed.tsx`
- Create: `src/app/events/[eventId]/fights/[fightId]/page.tsx`
- Create: `src/app/api/events/[eventId]/fights/[fightId]/route.ts`

- [ ] **Step 1: Create fight detail API route**

Create `src/app/api/events/[eventId]/fights/[fightId]/route.ts`:

```typescript
import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ eventId: string; fightId: string }> }
) {
  const { fightId } = await params;
  const db = getDb();

  const fight = db
    .prepare(
      `SELECT f.*,
        fa.*, fa.id as fighter_a_id, fa.name as fighter_a_name,
        fb.*, fb.id as fighter_b_id, fb.name as fighter_b_name
       FROM fights f
       JOIN fighters fa ON f.fighter_a_id = fa.id
       JOIN fighters fb ON f.fighter_b_id = fb.id
       WHERE f.id = ?`
    )
    .get(fightId);

  if (!fight) {
    return NextResponse.json({ error: "Fight not found" }, { status: 404 });
  }

  const predictions = db
    .prepare("SELECT * FROM predictions WHERE fight_id = ? ORDER BY source_type ASC, created_at DESC")
    .all(fightId);

  const recommendedBets = db
    .prepare("SELECT * FROM recommended_bets WHERE fight_id = ? ORDER BY confidence DESC")
    .all(fightId);

  const socialPosts = db
    .prepare("SELECT * FROM social_posts WHERE fight_id = ? ORDER BY posted_at DESC LIMIT 20")
    .all(fightId);

  // Separate fighter data from fight data
  const fighterA = {
    id: (fight as any).fighter_a_id,
    name: (fight as any).fighter_a_name,
    record_wins: (fight as any).record_wins,
    record_losses: (fight as any).record_losses,
    record_draws: (fight as any).record_draws,
    height: (fight as any).height,
    reach: (fight as any).reach,
    stance: (fight as any).stance,
    sig_strikes_per_min: (fight as any).sig_strikes_per_min,
    striking_accuracy: (fight as any).striking_accuracy,
    strikes_absorbed_per_min: (fight as any).strikes_absorbed_per_min,
    takedown_avg: (fight as any).takedown_avg,
    takedown_accuracy: (fight as any).takedown_accuracy,
    takedown_defense: (fight as any).takedown_defense,
    submission_avg: (fight as any).submission_avg,
    photo_url: (fight as any).photo_url,
  };

  // Re-query fighter B separately to avoid column name collisions
  const fighterB = db.prepare("SELECT * FROM fighters WHERE id = ?").get((fight as any).fighter_b_id);

  return NextResponse.json({
    fight,
    fighterA,
    fighterB,
    predictions,
    recommendedBets,
    socialPosts,
  });
}
```

- [ ] **Step 2: Create FighterHead2Head component**

Create `src/components/FighterHead2Head.tsx`:

```tsx
import Link from "next/link";

interface FighterSummary {
  id: number;
  name: string;
  record_wins: number;
  record_losses: number;
  record_draws: number;
  photo_url: string | null;
}

interface Props {
  fighterA: FighterSummary;
  fighterB: FighterSummary;
  probabilityA: number | null;
  probabilityB: number | null;
}

export default function FighterHead2Head({ fighterA, fighterB, probabilityA, probabilityB }: Props) {
  const probA = probabilityA ? Math.round(probabilityA * 100) : null;
  const probB = probabilityB ? Math.round(probabilityB * 100) : null;
  const aFavored = probA && probB ? probA >= probB : null;

  function record(f: FighterSummary) {
    return `${f.record_wins}-${f.record_losses}-${f.record_draws}`;
  }

  return (
    <div className="flex items-center justify-around py-6">
      <div className="text-center">
        <div className="w-20 h-20 bg-ufc-border rounded-full mx-auto mb-2 overflow-hidden">
          {fighterA.photo_url && (
            <img src={fighterA.photo_url} alt={fighterA.name} className="w-full h-full object-cover" />
          )}
        </div>
        <Link href={`/fighters/${fighterA.id}`} className="font-black text-white text-lg hover:text-ufc-gold transition-colors">
          {fighterA.name}
        </Link>
        <p className="text-gray-500 text-sm">{record(fighterA)}</p>
        {probA !== null && (
          <p className={`font-black text-2xl ${aFavored ? "text-ufc-teal" : "text-ufc-red"}`}>
            {probA}%
          </p>
        )}
      </div>

      <span className="vs-badge text-3xl">VS</span>

      <div className="text-center">
        <div className="w-20 h-20 bg-ufc-border rounded-full mx-auto mb-2 overflow-hidden">
          {fighterB.photo_url && (
            <img src={fighterB.photo_url} alt={fighterB.name} className="w-full h-full object-cover" />
          )}
        </div>
        <Link href={`/fighters/${fighterB.id}`} className="font-black text-white text-lg hover:text-ufc-gold transition-colors">
          {fighterB.name}
        </Link>
        <p className="text-gray-500 text-sm">{record(fighterB)}</p>
        {probB !== null && (
          <p className={`font-black text-2xl ${!aFavored ? "text-ufc-teal" : "text-ufc-red"}`}>
            {probB}%
          </p>
        )}
      </div>
    </div>
  );
}
```

- [ ] **Step 3: Create AIPrediction component**

Create `src/components/AIPrediction.tsx`:

```tsx
interface Props {
  reasoning: string | null;
  confidence: number | null;
  pickedFighterName: string | null;
}

export default function AIPrediction({ reasoning, confidence, pickedFighterName }: Props) {
  return (
    <div className="card-section border-ufc-gold">
      <h3 className="label-text text-ufc-gold mb-3">AI Prediction</h3>
      {reasoning ? (
        <>
          {pickedFighterName && confidence && (
            <p className="text-white font-bold mb-2">
              Pick: {pickedFighterName} ({Math.round(confidence * 100)}% confidence)
            </p>
          )}
          <p className="text-gray-400 text-sm whitespace-pre-line">{reasoning}</p>
        </>
      ) : (
        <p className="text-gray-600 text-sm">AI analysis not yet generated. Hit &quot;Refresh Data&quot; on the events page.</p>
      )}
    </div>
  );
}
```

- [ ] **Step 4: Create RecommendedBet component**

Create `src/components/RecommendedBet.tsx`:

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
  moneyline: "Moneyline",
  method: "Method of Victory",
  rounds: "Over/Under Rounds",
  parlay: "Parlay Suggestion",
};

export default function RecommendedBet({ bets }: Props) {
  return (
    <div className="card-section border-ufc-teal">
      <h3 className="label-text text-ufc-teal mb-3">Recommended Bets</h3>
      {bets.length > 0 ? (
        <div className="space-y-3">
          {bets.map((bet) => (
            <div key={bet.id} className="bg-ufc-black rounded p-3">
              <div className="flex justify-between items-center mb-1">
                <span className="text-white font-bold text-sm">
                  {BET_TYPE_LABELS[bet.bet_type] || bet.bet_type}: {bet.pick}
                </span>
                <span className="text-ufc-gold text-xs font-bold">
                  {Math.round(bet.confidence * 100)}% confident
                </span>
              </div>
              <p className="text-gray-400 text-sm">{bet.reasoning}</p>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-gray-600 text-sm">No bet recommendations yet.</p>
      )}
    </div>
  );
}
```

- [ ] **Step 5: Create CriticPicks component**

Create `src/components/CriticPicks.tsx`:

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
}

export default function CriticPicks({ picks, fighterAId, fighterAName, fighterBName }: Props) {
  const forA = picks.filter((p) => p.picked_fighter_id === fighterAId).length;
  const forB = picks.length - forA;

  return (
    <div className="card-section border-ufc-red">
      <h3 className="label-text text-ufc-red mb-3">Critic Picks</h3>
      {picks.length > 0 ? (
        <>
          <p className="text-white font-bold mb-3">
            {forA}-{forB} {forA > forB ? fighterAName : fighterBName}
          </p>
          <div className="space-y-2">
            {picks.map((pick) => (
              <div key={pick.source_name} className="flex items-center justify-between text-sm">
                <span className="text-gray-400">{pick.source_name}</span>
                <span
                  className={
                    pick.picked_fighter_id === fighterAId
                      ? "text-ufc-teal font-bold"
                      : "text-ufc-red font-bold"
                  }
                >
                  {pick.picked_fighter_id === fighterAId ? fighterAName : fighterBName}
                </span>
              </div>
            ))}
          </div>
        </>
      ) : (
        <p className="text-gray-600 text-sm">No critic picks available yet.</p>
      )}
    </div>
  );
}
```

- [ ] **Step 6: Create TaleOfTheTape component**

Create `src/components/TaleOfTheTape.tsx`:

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

function StatRow({ label, valA, valB, suffix }: { label: string; valA: string | number | null; valB: string | number | null; suffix?: string }) {
  const displayA = valA != null ? `${valA}${suffix || ""}` : "—";
  const displayB = valB != null ? `${valB}${suffix || ""}` : "—";

  return (
    <div className="grid grid-cols-3 text-sm py-1 border-b border-ufc-border/50">
      <span className="text-white text-right pr-4">{displayA}</span>
      <span className="text-gray-500 text-center text-xs">{label}</span>
      <span className="text-white text-left pl-4">{displayB}</span>
    </div>
  );
}

export default function TaleOfTheTape({ fighterA, fighterB }: Props) {
  return (
    <div className="card-section border-ufc-teal">
      <h3 className="label-text text-ufc-teal mb-3">Tale of the Tape</h3>
      <div className="grid grid-cols-3 text-xs text-gray-500 mb-2 pb-1 border-b border-ufc-border">
        <span className="text-right pr-4">{fighterA.name}</span>
        <span className="text-center">Stat</span>
        <span className="text-left pl-4">{fighterB.name}</span>
      </div>
      <StatRow label="Height" valA={fighterA.height} valB={fighterB.height} />
      <StatRow label="Reach" valA={fighterA.reach} valB={fighterB.reach} />
      <StatRow label="Stance" valA={fighterA.stance} valB={fighterB.stance} />
      <StatRow label="Sig. Str/Min" valA={fighterA.sig_strikes_per_min} valB={fighterB.sig_strikes_per_min} />
      <StatRow label="Str. Accuracy" valA={fighterA.striking_accuracy} valB={fighterB.striking_accuracy} suffix="%" />
      <StatRow label="Str. Absorbed" valA={fighterA.strikes_absorbed_per_min} valB={fighterB.strikes_absorbed_per_min} />
      <StatRow label="TD Avg" valA={fighterA.takedown_avg} valB={fighterB.takedown_avg} />
      <StatRow label="TD Accuracy" valA={fighterA.takedown_accuracy} valB={fighterB.takedown_accuracy} suffix="%" />
      <StatRow label="TD Defense" valA={fighterA.takedown_defense} valB={fighterB.takedown_defense} suffix="%" />
      <StatRow label="Sub Avg" valA={fighterA.submission_avg} valB={fighterB.submission_avg} />
    </div>
  );
}
```

- [ ] **Step 7: Create SocialFeed component**

Create `src/components/SocialFeed.tsx`:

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

export default function SocialFeed({ posts }: Props) {
  const xPosts = posts.filter((p) => p.platform === "x");
  const redditPosts = posts.filter((p) => p.platform === "reddit");

  function timeAgo(dateStr: string) {
    const diff = Date.now() - new Date(dateStr).getTime();
    const hours = Math.floor(diff / (1000 * 60 * 60));
    if (hours < 1) return "just now";
    if (hours < 24) return `${hours}h ago`;
    return `${Math.floor(hours / 24)}d ago`;
  }

  return (
    <div className="card-section border-gray-500">
      <h3 className="label-text text-gray-400 mb-3">Social Feed</h3>
      {posts.length > 0 ? (
        <div className="space-y-4">
          {xPosts.length > 0 && (
            <div>
              <p className="text-xs text-gray-500 font-bold mb-2">X (Twitter)</p>
              <div className="space-y-2">
                {xPosts.map((post) => (
                  <a key={post.id} href={post.url} target="_blank" rel="noopener noreferrer" className="block bg-ufc-black rounded p-3 hover:bg-ufc-border/30 transition-colors">
                    <div className="flex justify-between items-center mb-1">
                      <span className="text-white text-sm font-bold">@{post.author}</span>
                      <span className="text-gray-600 text-xs">{timeAgo(post.posted_at)}</span>
                    </div>
                    <p className="text-gray-400 text-sm">{post.content}</p>
                  </a>
                ))}
              </div>
            </div>
          )}
          {redditPosts.length > 0 && (
            <div>
              <p className="text-xs text-gray-500 font-bold mb-2">Reddit</p>
              <div className="space-y-2">
                {redditPosts.map((post) => (
                  <a key={post.id} href={post.url} target="_blank" rel="noopener noreferrer" className="block bg-ufc-black rounded p-3 hover:bg-ufc-border/30 transition-colors">
                    <div className="flex justify-between items-center mb-1">
                      <span className="text-white text-sm font-bold">u/{post.author}</span>
                      <span className="text-gray-600 text-xs">{timeAgo(post.posted_at)}</span>
                    </div>
                    <p className="text-gray-400 text-sm">{post.content}</p>
                  </a>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        <p className="text-gray-600 text-sm">No social posts fetched yet.</p>
      )}
    </div>
  );
}
```

- [ ] **Step 8: Create Fight Detail page**

Create `src/app/events/[eventId]/fights/[fightId]/page.tsx`:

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
```

- [ ] **Step 9: Verify page renders**

Run: `npm run dev`, navigate to `http://localhost:3000/events/1/fights/1`. Expected: Back link, empty states for all sections (no data yet — that's correct).

- [ ] **Step 10: Commit**

```bash
git add src/app/events/ src/app/api/events/ src/components/FighterHead2Head.tsx src/components/AIPrediction.tsx src/components/RecommendedBet.tsx src/components/CriticPicks.tsx src/components/TaleOfTheTape.tsx src/components/SocialFeed.tsx
git commit -m "feat: add Fight Detail page with all analysis components"
```

---

## Task 7: Fighter Profile Page

**Files:**
- Create: `src/app/fighters/[fighterId]/page.tsx`
- Create: `src/app/api/fighters/[fighterId]/route.ts`

- [ ] **Step 1: Create fighter API route**

Create `src/app/api/fighters/[fighterId]/route.ts`:

```typescript
import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ fighterId: string }> }
) {
  const { fighterId } = await params;
  const db = getDb();

  const fighter = db.prepare("SELECT * FROM fighters WHERE id = ?").get(fighterId);
  if (!fighter) {
    return NextResponse.json({ error: "Fighter not found" }, { status: 404 });
  }

  const recentFights = db
    .prepare(
      `SELECT f.id, e.name as event_name, e.date,
        CASE
          WHEN f.fighter_a_id = ? THEN fb.name
          ELSE fa.name
        END as opponent_name,
        f.weight_class
       FROM fights f
       JOIN events e ON f.event_id = e.id
       JOIN fighters fa ON f.fighter_a_id = fa.id
       JOIN fighters fb ON f.fighter_b_id = fb.id
       WHERE f.fighter_a_id = ? OR f.fighter_b_id = ?
       ORDER BY e.date DESC
       LIMIT 10`
    )
    .all(fighterId, fighterId, fighterId);

  return NextResponse.json({ fighter, recentFights });
}
```

- [ ] **Step 2: Create Fighter Profile page**

Create `src/app/fighters/[fighterId]/page.tsx`:

```tsx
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
            <img src={fighter.photo_url} alt={fighter.name} className="w-full h-full object-cover" />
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
```

- [ ] **Step 3: Commit**

```bash
git add src/app/fighters/ src/app/api/fighters/
git commit -m "feat: add Fighter Profile page with stats and recent fights"
```

---

## Task 8: Critics Hub Page

**Files:**
- Create: `src/app/critics/page.tsx`
- Create: `src/app/api/predictions/[eventId]/route.ts`

- [ ] **Step 1: Create predictions API route**

Create `src/app/api/predictions/[eventId]/route.ts`:

```typescript
import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ eventId: string }> }
) {
  const { eventId } = await params;
  const db = getDb();

  const fights = db
    .prepare(
      `SELECT f.id, fa.name as fighter_a_name, fb.name as fighter_b_name,
        f.fighter_a_id, f.fighter_b_id, f.bout_order
       FROM fights f
       JOIN fighters fa ON f.fighter_a_id = fa.id
       JOIN fighters fb ON f.fighter_b_id = fb.id
       WHERE f.event_id = ?
       ORDER BY f.bout_order DESC`
    )
    .all(eventId);

  const predictions = db
    .prepare(
      `SELECT p.* FROM predictions p
       JOIN fights f ON p.fight_id = f.id
       WHERE f.event_id = ? AND p.source_type = 'critic'
       ORDER BY p.source_name`
    )
    .all(eventId);

  const critics = [...new Set((predictions as any[]).map((p) => p.source_name))].sort();

  return NextResponse.json({ fights, predictions, critics });
}
```

- [ ] **Step 2: Create Critics Hub page**

Create `src/app/critics/page.tsx`:

```tsx
"use client";

import { useEffect, useState } from "react";

interface FightSummary {
  id: number;
  fighter_a_name: string;
  fighter_b_name: string;
  fighter_a_id: number;
  fighter_b_id: number;
}

interface PredictionData {
  fight_id: number;
  source_name: string;
  picked_fighter_id: number;
}

export default function CriticsHubPage() {
  const [events, setEvents] = useState<any[]>([]);
  const [selectedEventId, setSelectedEventId] = useState<number | null>(null);
  const [fights, setFights] = useState<FightSummary[]>([]);
  const [predictions, setPredictions] = useState<PredictionData[]>([]);
  const [critics, setCritics] = useState<string[]>([]);

  useEffect(() => {
    async function loadEvents() {
      const res = await fetch("/api/events");
      const data = await res.json();
      setEvents(data);
      if (data.length > 0) {
        setSelectedEventId(data[0].id);
      }
    }
    loadEvents();
  }, []);

  useEffect(() => {
    if (!selectedEventId) return;
    async function loadPredictions() {
      const res = await fetch(`/api/predictions/${selectedEventId}`);
      const data = await res.json();
      setFights(data.fights);
      setPredictions(data.predictions);
      setCritics(data.critics);
    }
    loadPredictions();
  }, [selectedEventId]);

  function getCriticPick(fightId: number, criticName: string): string | null {
    const pred = predictions.find(
      (p) => p.fight_id === fightId && p.source_name === criticName
    );
    if (!pred) return null;
    const fight = fights.find((f) => f.id === fightId);
    if (!fight) return null;
    return pred.picked_fighter_id === fight.fighter_a_id
      ? fight.fighter_a_name
      : fight.fighter_b_name;
  }

  function getConsensus(fightId: number): string {
    const fightPreds = predictions.filter((p) => p.fight_id === fightId);
    if (fightPreds.length === 0) return "—";
    const fight = fights.find((f) => f.id === fightId);
    if (!fight) return "—";
    const forA = fightPreds.filter((p) => p.picked_fighter_id === fight.fighter_a_id).length;
    const forB = fightPreds.length - forA;
    if (forA > forB) return `${fight.fighter_a_name} (${forA}-${forB})`;
    if (forB > forA) return `${fight.fighter_b_name} (${forB}-${forA})`;
    return "Split";
  }

  return (
    <div>
      <h1 className="label-text text-ufc-gold text-base mb-4">Critics Hub</h1>

      {events.length > 0 && (
        <div className="mb-6">
          <select
            value={selectedEventId ?? ""}
            onChange={(e) => setSelectedEventId(Number(e.target.value))}
            className="bg-ufc-dark border border-ufc-border text-white px-4 py-2 rounded text-sm"
          >
            {events.map((ev: any) => (
              <option key={ev.id} value={ev.id}>
                {ev.name}
              </option>
            ))}
          </select>
        </div>
      )}

      {fights.length > 0 && critics.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="border-b border-ufc-border">
                <th className="text-left text-gray-500 py-2 px-3">Fight</th>
                {critics.map((c) => (
                  <th key={c} className="text-center text-gray-500 py-2 px-3">
                    {c}
                  </th>
                ))}
                <th className="text-center text-ufc-gold py-2 px-3">Consensus</th>
              </tr>
            </thead>
            <tbody>
              {fights.map((fight) => (
                <tr key={fight.id} className="border-b border-ufc-border/50">
                  <td className="text-white py-2 px-3 font-bold">
                    {fight.fighter_a_name} vs {fight.fighter_b_name}
                  </td>
                  {critics.map((c) => {
                    const pick = getCriticPick(fight.id, c);
                    const isA = pick === fight.fighter_a_name;
                    return (
                      <td
                        key={c}
                        className={`text-center py-2 px-3 font-bold ${
                          pick
                            ? isA
                              ? "text-ufc-teal"
                              : "text-ufc-red"
                            : "text-gray-600"
                        }`}
                      >
                        {pick ?? "—"}
                      </td>
                    );
                  })}
                  <td className="text-center text-ufc-gold py-2 px-3 font-bold">
                    {getConsensus(fight.id)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-gray-500 text-center py-16">
          No predictions available yet. Refresh data from the Events page first.
        </p>
      )}
    </div>
  );
}
```

- [ ] **Step 3: Commit**

```bash
git add src/app/critics/ src/app/api/predictions/
git commit -m "feat: add Critics Hub page with prediction matrix"
```

---

## Task 9: Python Scraper — Events & Fighters

**Files:**
- Create: `scraper/requirements.txt`
- Create: `scraper/config.py`
- Create: `scraper/scrape_events.py`
- Create: `scraper/scrape_fighters.py`

- [ ] **Step 1: Create requirements.txt**

Create `scraper/requirements.txt`:

```
beautifulsoup4==4.12.3
requests==2.32.3
praw==7.8.1
anthropic==0.42.0
```

- [ ] **Step 2: Set up Python virtual environment**

Run:
```bash
cd scraper && python3 -m venv venv && source venv/bin/activate && pip install -r requirements.txt
```

- [ ] **Step 3: Create config.py**

Create `scraper/config.py`:

```python
import os

DB_PATH = os.path.join(os.path.dirname(__file__), "..", "database", "ufc.db")

SCRAPE_DELAY = 2  # seconds between requests

CRITICS = [
    {"name": "Ariel Helwani", "x_handle": "araborteaux"},
    {"name": "Brett Okamoto", "x_handle": "bokaborteaux"},
    {"name": "Luke Thomas", "x_handle": "lthomasnews"},
    {"name": "Dan Hardy", "x_handle": "danhardy"},
    {"name": "Chael Sonnen", "x_handle": "chaelsonnen"},
    {"name": "Robin Black", "x_handle": "robinblackmma"},
    {"name": "Jack Slack", "x_handle": "jackslackmma"},
    {"name": "Michael Bisping", "x_handle": "bisaborteaux"},
    {"name": "Daniel Cormier", "x_handle": "dc_mma"},
    {"name": "Teddy Atlas", "x_handle": "taborteaux"},
    {"name": "MMAJunkie", "x_handle": "mmajunkie"},
]

UFC_EVENTS_URL = "https://www.ufc.com/events"
SHERDOG_BASE_URL = "https://www.sherdog.com"
TAPOLOGY_BASE_URL = "https://www.tapology.com"
```

- [ ] **Step 4: Create scrape_events.py**

Create `scraper/scrape_events.py`:

```python
import sqlite3
import time
import requests
from bs4 import BeautifulSoup
from config import DB_PATH, SCRAPE_DELAY, UFC_EVENTS_URL


def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def scrape_upcoming_events():
    """Scrape upcoming UFC events from UFC.com."""
    headers = {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36"
    }

    print("Scraping UFC events...")
    try:
        resp = requests.get(UFC_EVENTS_URL, headers=headers, timeout=15)
        resp.raise_for_status()
    except requests.RequestException as e:
        print(f"Failed to fetch events page: {e}")
        return []

    soup = BeautifulSoup(resp.text, "html.parser")
    events = []

    # UFC.com event cards — structure may change, so we try multiple selectors
    event_items = soup.select(".c-card-event--result__headline, .c-card-event--result")
    if not event_items:
        event_items = soup.select("[data-main-card-timestamp]")

    # Fallback: look for event links
    if not event_items:
        event_links = soup.select('a[href*="/event/"]')
        for link in event_links[:10]:
            title = link.get_text(strip=True)
            href = link.get("href", "")
            if title and "/event/" in href:
                events.append({
                    "name": title,
                    "date": "",
                    "venue": "",
                    "location": "",
                    "url": href if href.startswith("http") else f"https://www.ufc.com{href}",
                })

    print(f"Found {len(events)} events")

    # For each event, try to scrape the detail page for fight card
    db = get_db()
    for event_data in events:
        if not event_data.get("url"):
            continue

        time.sleep(SCRAPE_DELAY)
        scrape_event_detail(db, event_data)

    db.close()
    return events


def scrape_event_detail(db, event_data):
    """Scrape an individual event page for fights."""
    headers = {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36"
    }

    url = event_data["url"]
    print(f"  Scraping event detail: {url}")

    try:
        resp = requests.get(url, headers=headers, timeout=15)
        resp.raise_for_status()
    except requests.RequestException as e:
        print(f"  Failed to fetch event detail: {e}")
        return

    soup = BeautifulSoup(resp.text, "html.parser")

    # Extract event info
    name = event_data.get("name", "Unknown Event")
    date = ""
    venue = ""
    location = ""

    # Try to find date
    date_el = soup.select_one("[data-main-card-timestamp]")
    if date_el:
        date = date_el.get("data-main-card-timestamp", "")

    # Try to find venue/location
    venue_el = soup.select_one(".field--name-venue")
    if venue_el:
        venue = venue_el.get_text(strip=True)

    location_el = soup.select_one(".field--name-location")
    if location_el:
        location = location_el.get_text(strip=True)

    # Upsert event
    cursor = db.execute(
        """INSERT INTO events (name, date, venue, location)
           VALUES (?, ?, ?, ?)
           ON CONFLICT DO NOTHING""",
        (name, date, venue, location),
    )

    if cursor.lastrowid:
        event_id = cursor.lastrowid
    else:
        row = db.execute("SELECT id FROM events WHERE name = ?", (name,)).fetchone()
        event_id = row["id"] if row else None

    if not event_id:
        return

    # Extract fights from the card
    fight_cards = soup.select(".c-listing-fight")
    bout_order = len(fight_cards)

    for fight_el in fight_cards:
        fighters = fight_el.select(".c-listing-fight__corner-name")
        if len(fighters) < 2:
            continue

        name_a = fighters[0].get_text(strip=True)
        name_b = fighters[1].get_text(strip=True)

        if not name_a or not name_b:
            continue

        # Determine card position
        card_position = "main"
        parent = fight_el.find_parent(class_="fight-card-prelims")
        if parent:
            card_position = "prelim"

        # Upsert fighters
        fighter_a_id = upsert_fighter(db, name_a)
        fighter_b_id = upsert_fighter(db, name_b)

        # Weight class
        weight_el = fight_el.select_one(".c-listing-fight__class-text")
        weight_class = weight_el.get_text(strip=True) if weight_el else ""

        # Insert fight
        db.execute(
            """INSERT OR IGNORE INTO fights (event_id, fighter_a_id, fighter_b_id, weight_class, card_position, bout_order)
               VALUES (?, ?, ?, ?, ?, ?)""",
            (event_id, fighter_a_id, fighter_b_id, weight_class, card_position, bout_order),
        )
        bout_order -= 1

    db.commit()


def upsert_fighter(db, name):
    """Insert fighter if not exists, return id."""
    row = db.execute("SELECT id FROM fighters WHERE name = ?", (name,)).fetchone()
    if row:
        return row["id"]
    cursor = db.execute("INSERT INTO fighters (name) VALUES (?)", (name,))
    db.commit()
    return cursor.lastrowid


if __name__ == "__main__":
    scrape_upcoming_events()
```

- [ ] **Step 5: Create scrape_fighters.py**

Create `scraper/scrape_fighters.py`:

```python
import sqlite3
import time
import requests
from bs4 import BeautifulSoup
from config import DB_PATH, SCRAPE_DELAY, SHERDOG_BASE_URL


def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def scrape_fighter_stats():
    """Scrape detailed stats for all fighters in the database."""
    db = get_db()
    fighters = db.execute("SELECT id, name FROM fighters").fetchall()
    print(f"Updating stats for {len(fighters)} fighters...")

    for fighter in fighters:
        time.sleep(SCRAPE_DELAY)
        update_fighter_from_sherdog(db, fighter["id"], fighter["name"])

    db.close()


def update_fighter_from_sherdog(db, fighter_id, name):
    """Search Sherdog for a fighter and update their stats."""
    headers = {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36"
    }

    # Search for fighter
    search_url = f"{SHERDOG_BASE_URL}/stats/fightfinder?SearchTxt={requests.utils.quote(name)}"
    print(f"  Looking up {name}...")

    try:
        resp = requests.get(search_url, headers=headers, timeout=15)
        resp.raise_for_status()
    except requests.RequestException as e:
        print(f"  Failed to search for {name}: {e}")
        return

    soup = BeautifulSoup(resp.text, "html.parser")

    # Find first result link
    result_link = soup.select_one('a[href*="/fighter/"]')
    if not result_link:
        print(f"  No Sherdog profile found for {name}")
        return

    profile_url = result_link.get("href", "")
    if not profile_url.startswith("http"):
        profile_url = f"{SHERDOG_BASE_URL}{profile_url}"

    time.sleep(SCRAPE_DELAY)

    # Fetch fighter profile
    try:
        resp = requests.get(profile_url, headers=headers, timeout=15)
        resp.raise_for_status()
    except requests.RequestException as e:
        print(f"  Failed to fetch profile for {name}: {e}")
        return

    soup = BeautifulSoup(resp.text, "html.parser")

    # Extract data — selectors are best-effort, Sherdog layout changes
    updates = {}

    # Record
    record_el = soup.select_one(".record, .bio_graph .counter")
    if record_el:
        text = record_el.get_text(strip=True)
        parts = text.replace(" ", "").split("-")
        if len(parts) >= 2:
            try:
                updates["record_wins"] = int(parts[0])
                updates["record_losses"] = int(parts[1])
                updates["record_draws"] = int(parts[2]) if len(parts) > 2 else 0
            except ValueError:
                pass

    # Nickname
    nick_el = soup.select_one(".nickname, .bio_graph .nickname")
    if nick_el:
        updates["nickname"] = nick_el.get_text(strip=True).strip('"')

    # Height
    height_el = soup.select_one('[itemprop="height"], .item.height .new_value')
    if height_el:
        updates["height"] = height_el.get_text(strip=True)

    # Weight class
    wc_el = soup.select_one('[itemprop="weight"], .item.wclass .new_value')
    if wc_el:
        updates["weight_class"] = wc_el.get_text(strip=True)

    # Photo
    photo_el = soup.select_one(".profile_image img, .bio_graph img")
    if photo_el and photo_el.get("src"):
        updates["photo_url"] = photo_el["src"]

    if updates:
        set_clause = ", ".join(f"{k} = ?" for k in updates.keys())
        values = list(updates.values()) + [fighter_id]
        db.execute(
            f"UPDATE fighters SET {set_clause}, updated_at = datetime('now') WHERE id = ?",
            values,
        )
        db.commit()
        print(f"  Updated {name}: {list(updates.keys())}")
    else:
        print(f"  No data extracted for {name}")


if __name__ == "__main__":
    scrape_fighter_stats()
```

- [ ] **Step 6: Commit**

```bash
git add scraper/
git commit -m "feat: add Python scrapers for UFC events and fighter stats"
```

---

## Task 10: Python Scraper — Social Media

**Files:**
- Create: `scraper/scrape_social.py`

- [ ] **Step 1: Create scrape_social.py**

Create `scraper/scrape_social.py`:

```python
import sqlite3
import time
import requests
from config import DB_PATH, SCRAPE_DELAY, CRITICS


def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def scrape_social_posts():
    """Fetch social media posts related to upcoming fights."""
    db = get_db()

    fights = db.execute(
        """SELECT f.id, fa.name as fighter_a, fb.name as fighter_b
           FROM fights f
           JOIN fighters fa ON f.fighter_a_id = fa.id
           JOIN fighters fb ON f.fighter_b_id = fb.id
           JOIN events e ON f.event_id = e.id
           WHERE e.date >= date('now', '-1 day')"""
    ).fetchall()

    print(f"Fetching social posts for {len(fights)} fights...")

    for fight in fights:
        # Clear old posts for this fight
        db.execute("DELETE FROM social_posts WHERE fight_id = ?", (fight["id"],))

        scrape_reddit_posts(db, fight)
        time.sleep(SCRAPE_DELAY)

    db.commit()
    db.close()


def scrape_reddit_posts(db, fight):
    """Search Reddit for discussion about a fight."""
    headers = {
        "User-Agent": "UFCBettingCentre/1.0"
    }

    query = f"{fight['fighter_a']} vs {fight['fighter_b']}"
    # Reddit JSON search endpoint (no auth required)
    url = f"https://www.reddit.com/r/MMA/search.json?q={requests.utils.quote(query)}&sort=new&limit=10&restrict_sr=on"

    print(f"  Reddit search: {query}")

    try:
        resp = requests.get(url, headers=headers, timeout=15)
        resp.raise_for_status()
        data = resp.json()
    except (requests.RequestException, ValueError) as e:
        print(f"  Reddit search failed: {e}")
        return

    posts = data.get("data", {}).get("children", [])

    for post in posts[:5]:
        post_data = post.get("data", {})
        title = post_data.get("title", "")
        author = post_data.get("author", "unknown")
        permalink = post_data.get("permalink", "")
        created = post_data.get("created_utc", 0)

        if not title:
            continue

        url = f"https://www.reddit.com{permalink}"
        content = title
        selftext = post_data.get("selftext", "")
        if selftext:
            content = f"{title}\n\n{selftext[:300]}"

        from datetime import datetime, timezone
        posted_at = datetime.fromtimestamp(created, tz=timezone.utc).isoformat()

        db.execute(
            """INSERT INTO social_posts (fight_id, platform, author, content, url, posted_at)
               VALUES (?, 'reddit', ?, ?, ?, ?)""",
            (fight["id"], author, content, url, posted_at),
        )

    # Also search r/MMAbetting
    time.sleep(SCRAPE_DELAY)
    url_betting = f"https://www.reddit.com/r/MMAbetting/search.json?q={requests.utils.quote(query)}&sort=new&limit=5&restrict_sr=on"

    try:
        resp = requests.get(url_betting, headers=headers, timeout=15)
        resp.raise_for_status()
        data = resp.json()
    except (requests.RequestException, ValueError):
        return

    posts = data.get("data", {}).get("children", [])
    for post in posts[:3]:
        post_data = post.get("data", {})
        title = post_data.get("title", "")
        author = post_data.get("author", "unknown")
        permalink = post_data.get("permalink", "")
        created = post_data.get("created_utc", 0)

        if not title:
            continue

        url = f"https://www.reddit.com{permalink}"

        from datetime import datetime, timezone
        posted_at = datetime.fromtimestamp(created, tz=timezone.utc).isoformat()

        db.execute(
            """INSERT INTO social_posts (fight_id, platform, author, content, url, posted_at)
               VALUES (?, 'reddit', ?, ?, ?, ?)""",
            (fight["id"], author, title, url, posted_at),
        )


def scrape_x_posts(db, fight):
    """
    Placeholder for X/Twitter scraping.
    X's API requires authentication. Options:
    1. Use X API v2 with bearer token (requires developer account)
    2. Use Nitter instances for scraping (availability varies)
    3. Manual curation

    For now, this is a no-op. The user can add their X API credentials
    to .env.local and this function can be expanded.
    """
    print(f"  X scraping not configured (requires API credentials)")
    pass


if __name__ == "__main__":
    scrape_social_posts()
```

- [ ] **Step 2: Commit**

```bash
git add scraper/scrape_social.py
git commit -m "feat: add social media scraper (Reddit active, X placeholder)"
```

---

## Task 11: AI Analysis with Claude API

**Files:**
- Create: `scraper/analyze.py`

- [ ] **Step 1: Create analyze.py**

Create `scraper/analyze.py`:

```python
import sqlite3
import json
import os
from anthropic import Anthropic
from config import DB_PATH, CRITICS


def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def generate_predictions():
    """Generate AI predictions for all upcoming fights."""
    api_key = os.environ.get("ANTHROPIC_API_KEY")
    if not api_key:
        print("ANTHROPIC_API_KEY not set. Skipping AI analysis.")
        return

    client = Anthropic(api_key=api_key)
    db = get_db()

    fights = db.execute(
        """SELECT f.id, f.weight_class,
            fa.id as fa_id, fa.name as fa_name, fa.record_wins as fa_wins,
            fa.record_losses as fa_losses, fa.record_draws as fa_draws,
            fa.height as fa_height, fa.reach as fa_reach, fa.stance as fa_stance,
            fa.sig_strikes_per_min as fa_sspm, fa.striking_accuracy as fa_sacc,
            fa.takedown_avg as fa_td, fa.takedown_accuracy as fa_tdacc,
            fa.takedown_defense as fa_tddef, fa.submission_avg as fa_sub,
            fb.id as fb_id, fb.name as fb_name, fb.record_wins as fb_wins,
            fb.record_losses as fb_losses, fb.record_draws as fb_draws,
            fb.height as fb_height, fb.reach as fb_reach, fb.stance as fb_stance,
            fb.sig_strikes_per_min as fb_sspm, fb.striking_accuracy as fb_sacc,
            fb.takedown_avg as fb_td, fb.takedown_accuracy as fb_tdacc,
            fb.takedown_defense as fb_tddef, fb.submission_avg as fb_sub
           FROM fights f
           JOIN fighters fa ON f.fighter_a_id = fa.id
           JOIN fighters fb ON f.fighter_b_id = fb.id
           JOIN events e ON f.event_id = e.id
           WHERE e.date >= date('now', '-1 day')"""
    ).fetchall()

    print(f"Generating AI analysis for {len(fights)} fights...")

    for fight in fights:
        # Clear old AI predictions for this fight
        db.execute(
            "DELETE FROM predictions WHERE fight_id = ? AND source_type = 'ai'",
            (fight["id"],),
        )
        db.execute("DELETE FROM recommended_bets WHERE fight_id = ?", (fight["id"],))

        analyze_fight(client, db, fight)

    db.commit()
    db.close()


def analyze_fight(client, db, fight):
    """Generate AI prediction for a single fight."""
    fighter_a_stats = format_fighter(fight, "fa")
    fighter_b_stats = format_fighter(fight, "fb")

    prompt = f"""You are an expert MMA analyst. Analyze this upcoming UFC fight and provide your prediction.

FIGHTER A: {fight['fa_name']}
Record: {fight['fa_wins']}-{fight['fa_losses']}-{fight['fa_draws']}
{fighter_a_stats}

FIGHTER B: {fight['fb_name']}
Record: {fight['fb_wins']}-{fight['fb_losses']}-{fight['fb_draws']}
{fighter_b_stats}

Weight Class: {fight['weight_class']}

Respond with a JSON object (no markdown, just raw JSON) with this exact structure:
{{
  "picked_winner": "A" or "B",
  "winner_confidence": 0.50 to 0.99,
  "loser_confidence": 0.01 to 0.50,
  "analysis": "Full fight analysis covering striking, grappling, cardio, recent form, stylistic matchup, and key factors. 3-5 paragraphs.",
  "recommended_bets": [
    {{
      "bet_type": "moneyline" or "method" or "rounds" or "parlay",
      "pick": "description of the bet",
      "reasoning": "why this bet makes sense",
      "confidence": 0.50 to 0.99
    }}
  ]
}}

Include 2-4 recommended bets. Be specific and analytical. The confidence values for both fighters must sum to 1.0."""

    print(f"  Analyzing: {fight['fa_name']} vs {fight['fb_name']}...")

    try:
        response = client.messages.create(
            model="claude-sonnet-4-20250514",
            max_tokens=2000,
            messages=[{"role": "user", "content": prompt}],
        )

        text = response.content[0].text.strip()
        # Try to extract JSON if wrapped in markdown
        if text.startswith("```"):
            text = text.split("```")[1]
            if text.startswith("json"):
                text = text[4:]
            text = text.strip()

        result = json.loads(text)
    except Exception as e:
        print(f"  AI analysis failed: {e}")
        return

    # Determine winner
    winner_id = fight["fa_id"] if result["picked_winner"] == "A" else fight["fb_id"]
    loser_id = fight["fb_id"] if result["picked_winner"] == "A" else fight["fa_id"]

    # Insert predictions (one for winner, one for loser)
    db.execute(
        """INSERT INTO predictions (fight_id, source_type, source_name, picked_fighter_id, confidence, reasoning)
           VALUES (?, 'ai', 'Claude AI', ?, ?, ?)""",
        (fight["id"], winner_id, result["winner_confidence"], result["analysis"]),
    )
    db.execute(
        """INSERT INTO predictions (fight_id, source_type, source_name, picked_fighter_id, confidence, reasoning)
           VALUES (?, 'ai', 'Claude AI', ?, ?, NULL)""",
        (fight["id"], loser_id, result["loser_confidence"]),
    )

    # Insert recommended bets
    for bet in result.get("recommended_bets", []):
        db.execute(
            """INSERT INTO recommended_bets (fight_id, bet_type, pick, reasoning, confidence)
               VALUES (?, ?, ?, ?, ?)""",
            (
                fight["id"],
                bet["bet_type"],
                bet["pick"],
                bet["reasoning"],
                bet["confidence"],
            ),
        )

    print(f"  Done: picked {fight['fa_name'] if result['picked_winner'] == 'A' else fight['fb_name']}")


def format_fighter(fight, prefix):
    """Format fighter stats for the prompt."""
    parts = []
    if fight[f"{prefix}_height"]:
        parts.append(f"Height: {fight[f'{prefix}_height']}")
    if fight[f"{prefix}_reach"]:
        parts.append(f"Reach: {fight[f'{prefix}_reach']}")
    if fight[f"{prefix}_stance"]:
        parts.append(f"Stance: {fight[f'{prefix}_stance']}")
    if fight[f"{prefix}_sspm"]:
        parts.append(f"Sig. Strikes/Min: {fight[f'{prefix}_sspm']}")
    if fight[f"{prefix}_sacc"]:
        parts.append(f"Striking Accuracy: {fight[f'{prefix}_sacc']}%")
    if fight[f"{prefix}_td"]:
        parts.append(f"Takedown Avg: {fight[f'{prefix}_td']}")
    if fight[f"{prefix}_tdacc"]:
        parts.append(f"Takedown Accuracy: {fight[f'{prefix}_tdacc']}%")
    if fight[f"{prefix}_tddef"]:
        parts.append(f"Takedown Defense: {fight[f'{prefix}_tddef']}%")
    if fight[f"{prefix}_sub"]:
        parts.append(f"Submission Avg: {fight[f'{prefix}_sub']}")
    return "\n".join(parts) if parts else "No detailed stats available"


if __name__ == "__main__":
    generate_predictions()
```

- [ ] **Step 2: Commit**

```bash
git add scraper/analyze.py
git commit -m "feat: add Claude API fight analysis and bet recommendation generator"
```

---

## Task 12: Refresh API Route (Orchestrator)

**Files:**
- Create: `src/app/api/refresh/route.ts`

- [ ] **Step 1: Create the refresh API route**

Create `src/app/api/refresh/route.ts`:

```typescript
import { NextResponse } from "next/server";
import { exec } from "child_process";
import { promisify } from "util";
import path from "path";

const execAsync = promisify(exec);

export async function POST() {
  const scraperDir = path.join(process.cwd(), "scraper");
  const pythonPath = path.join(scraperDir, "venv", "bin", "python3");

  const steps = [
    { name: "Scraping events", script: "scrape_events.py" },
    { name: "Scraping fighter stats", script: "scrape_fighters.py" },
    { name: "Fetching social posts", script: "scrape_social.py" },
    { name: "Generating AI analysis", script: "analyze.py" },
  ];

  const results: { step: string; status: string; error?: string }[] = [];

  for (const step of steps) {
    try {
      console.log(`[Refresh] ${step.name}...`);
      const { stdout, stderr } = await execAsync(
        `${pythonPath} ${step.script}`,
        {
          cwd: scraperDir,
          timeout: 120000,
          env: {
            ...process.env,
            PYTHONPATH: scraperDir,
          },
        }
      );
      if (stdout) console.log(stdout);
      if (stderr) console.error(stderr);
      results.push({ step: step.name, status: "success" });
    } catch (error: any) {
      console.error(`[Refresh] ${step.name} failed:`, error.message);
      results.push({
        step: step.name,
        status: "error",
        error: error.message,
      });
      // Continue with remaining steps even if one fails
    }
  }

  const allSuccess = results.every((r) => r.status === "success");

  return NextResponse.json({
    status: allSuccess ? "complete" : "partial",
    results,
  });
}
```

- [ ] **Step 2: Verify end-to-end flow**

Run:
```bash
npm run dev
```

Open `http://localhost:3000`, click "Refresh Data". Check terminal output for scraper logs. Expected: scrapers run sequentially, data appears in the UI after refresh completes.

- [ ] **Step 3: Commit**

```bash
git add src/app/api/refresh/route.ts
git commit -m "feat: add refresh API route to orchestrate scraping and AI analysis"
```

---

## Task 13: Environment & Polish

**Files:**
- Create: `.env.local.example`
- Modify: `src/app/page.tsx` (add refresh status feedback)

- [ ] **Step 1: Create .env.local.example**

Create `.env.local.example`:

```
# Required for AI fight analysis
ANTHROPIC_API_KEY=your-api-key-here
```

- [ ] **Step 2: Add refresh status feedback to Events page**

In `src/app/page.tsx`, update the `handleRefresh` function to show status:

Replace the existing `handleRefresh` function and add state:

```tsx
const [refreshStatus, setRefreshStatus] = useState<string | null>(null);

async function handleRefresh() {
  setRefreshing(true);
  setRefreshStatus("Running scrapers...");
  try {
    const res = await fetch("/api/refresh", { method: "POST" });
    const data = await res.json();
    if (data.status === "complete") {
      setRefreshStatus("All data updated successfully!");
    } else {
      const errors = data.results
        .filter((r: any) => r.status === "error")
        .map((r: any) => r.step)
        .join(", ");
      setRefreshStatus(`Partial update. Failed: ${errors}`);
    }
    await loadEvents();
  } catch {
    setRefreshStatus("Refresh failed. Check console for errors.");
  } finally {
    setRefreshing(false);
    setTimeout(() => setRefreshStatus(null), 5000);
  }
}
```

Add the status display below the button area (inside the flex container):

```tsx
{refreshStatus && (
  <p className={`text-sm mt-2 ${refreshStatus.includes("failed") || refreshStatus.includes("Failed") ? "text-ufc-red" : "text-ufc-teal"}`}>
    {refreshStatus}
  </p>
)}
```

- [ ] **Step 3: Final build check**

Run:
```bash
npm run build
```

Expected: Build succeeds with no errors.

- [ ] **Step 4: Commit**

```bash
git add .env.local.example src/app/page.tsx
git commit -m "feat: add env example and refresh status feedback"
```

---

## Task 14: End-to-End Verification

- [ ] **Step 1: Set up environment**

```bash
cp .env.local.example .env.local
# Edit .env.local and add your ANTHROPIC_API_KEY
```

- [ ] **Step 2: Ensure Python venv is ready**

```bash
cd scraper && source venv/bin/activate && pip install -r requirements.txt && cd ..
```

- [ ] **Step 3: Start the app and test full flow**

```bash
npm run dev
```

Test the following flow:
1. Open `http://localhost:3000` — see empty state with "Refresh Data" button
2. Click "Refresh Data" — watch terminal for scraper output
3. After refresh, events should appear on the page
4. Click into an event — see the fight card with fighter names and win probabilities
5. Click into a fight — see AI prediction, recommended bets, critic picks (if available), tale of the tape, and social feed
6. Click a fighter name — see their profile page
7. Navigate to Critics Hub — see the prediction matrix

- [ ] **Step 4: Final commit**

```bash
git add -A
git commit -m "chore: end-to-end verification complete"
```
