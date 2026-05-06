# UFC Betting Centre — Brutalist UI Redesign

## Overview

Replace the current generic dark-dashboard UI with a brutalist editorial system. Goal: make the app look designed and opinionated rather than AI-generated, while keeping fight odds (AI win probability + recommended bets) the loudest element on every screen.

This spec covers the visual design only. Data architecture, scrapers, schema, and routing are unchanged.

## Design Direction

Brutalist / editorial-punk:

- Hard rules instead of rounded cards. Borders mean something — 2px white for hero containers, 1px gray for secondary rows.
- Mix of display, mono, and body type. Each typeface has a job; you can tell what kind of information you're looking at by which font it's set in.
- High contrast. Pure black backgrounds, bone-white text, accent reds and teals. No gradients.
- Mono labels with bracketed/numbered indices (`[ 01 / 13 ]`, `[ MAIN EVENT ]`) — gives the data a print-like, opinionated read.
- Asymmetric grids. Hero blocks split into uneven columns rather than centered cards.

## Type System

Three Google Fonts:

| Font | Role | Used for |
|---|---|---|
| **Anton** | Display | Fighter names, page titles, win probabilities, section titles |
| **JetBrains Mono** | Data / labels | Records, percentages, breadcrumbs, timestamps, mono indices, button labels |
| **Inter** | Body | AI analysis prose, social posts, descriptions |

Loaded via `<link>` from Google Fonts in `app/layout.tsx`. Tailwind extended with `font-display`, `font-mono`, `font-body` utilities.

**Hierarchy guidelines:**

- Page titles (e.g. "UPCOMING EVENTS"): Anton, 48–64px
- Fighter names: Anton, 30–38px in lists, up to 90px probabilities on detail
- Section titles: Anton 24px next to a 2px colored rule
- Mono labels: 9–11px, uppercase, letter-spacing 1–3px, color `#666` or accent
- Body prose: Inter 13–14px, line-height 1.5–1.6, color `#ddd`

## Color Palette

Keep the existing tokens (`ufc-red`, `ufc-gold`, `ufc-teal`, `ufc-black`) but tighten their roles. Each color has one job:

| Token | Hex | Role |
|---|---|---|
| `ufc-black` | `#0a0a0a` | Page background |
| `ufc-dark` | `#0d0d0d` | Container background |
| `ufc-darker` | `#000` | Inset / nested panels |
| `ufc-border` | `#333` | Default 1px borders |
| `ufc-border-soft` | `#1f1f1f` | Internal dividers inside hero blocks |
| `ufc-white` | `#fff` | Primary text + 2px hero borders |
| `ufc-red` | `#e63946` | Brand accent — VS bars, primary CTAs, "next event" badge, current nav, breaking dividers |
| `ufc-gold` | `#b8860b` | Recommended-bet labels, primary bet container border |
| `ufc-teal` | `#4ecdc4` | Favored fighter probability, AI pick highlight, winning stat in tale of the tape |
| `ufc-gray-1` | `#888` | Underdog probability, secondary text |
| `ufc-gray-2` | `#666` | Mono label color, tertiary text |

No gradients anywhere. No drop shadows.

## Photography

All fighter photos are filtered with the same CSS treatment to keep them on-system:

```css
.bw-photo {
  filter: grayscale(1) contrast(1.4) brightness(0.95);
  object-fit: cover;
  object-position: center top;
}
```

Renders photos as high-contrast B&W. The red accents elsewhere on the page stay as the only color hits, giving the design a single-color-pop energy. Apply via a `<FighterPhoto />` component to keep treatment consistent.

## Component Patterns

### `<Navbar />`
- Top bar with 2px white bottom border
- Left: Anton wordmark `UFC·BC` (red bullet separator), then mono nav links
- Right: mono `LAST SYNC · HH:MM GMT` timestamp showing last data refresh
- Active link: white text + 2px red bottom border

### `<SectionRule />`
Reusable component for major page sections. Three slots: Anton title, hard rule (color is a prop — red/gold/gray), mono meta on the right.

```
SECTION TITLE ━━━━━━━━━━━━━━━━━━━━━━ META
```

### `<FightRow variant="full" | "compact">`
- **Full** (used in main card and on fight detail page):
  - 2px white border
  - Three-column grid: Fighter A | VS gutter (`#000` background) | Fighter B
  - Each column: mono context label, Anton fighter name, mono record, then 78px Anton probability (teal for favored, gray for underdog)
  - Footer bar (`#0f0f0f`): mono `RECOMMENDED BET` label + Anton bet text on left, mono % + red arrow on right
- **Compact** (used in prelims):
  - 1px gray border, 14px padding
  - Single row: index number, fighter names with VS, weight class, favored probability, arrow
  - Underdog name rendered in `ufc-gray-1`

### `<EventHero />` (events list)
- 2px white border, three-column grid (1.4 / 1.4 / 1)
- Left col: NEXT badge + date label + Anton event name + main event line + stat counters
- Middle col: two B&W fighter photos with VS badge overlaid in the middle (red badge with 2px white border)
- Right col: black background, mono COUNTDOWN label, Anton Xd Yh, mono "→ ENTER FIGHT CARD" link

### `<EventRow />` (events list, secondary events)
- 1px gray border
- Five-column grid: index `02` | event name + main event subtitle | date + fight count | red arrow

### `<HeadToHead />` (fight detail hero)
- 2px white border, two-column grid for fighters
- Each fighter: 200px square B&W photo + name/record/90px probability
- Across the bottom: black bar with red Anton "VS" letter-spaced 4px

### `<AIPredictionSection />`
- Section rule (red line)
- Two-column grid: pick callout (teal border, Anton fighter name + method) | Inter prose analysis

### `<RecommendedBetsGrid />`
- Section rule (gold line)
- Three-column grid of bet cards
- Primary bet: gold border + dark gold-tinted fill (`#0f0d05`)
- Secondary bets: 1px gray border
- Each card: mono category label, Anton bet text, Inter rationale, big mono confidence %

### `<CriticPicksTable />`
- Section rule (red line, meta = `CONSENSUS · X-Y FIGHTER`)
- Rows of 1px gray dividers, three columns: Anton critic name | Inter italic pull-quote | mono pick (teal if matches AI pick, red if not)
- Footer: "SHOW ALL N →" link in mono

### `<TaleOfTheTape />`
- Section rule (gray line)
- Single panel with three-column rows: stat A | mono label centered | stat B
- Winning stat per row colored teal and bolded

### `<SocialFeedGrid />`
- Section rule (gray line)
- Two-column grid of post cards
- Each card: mono header (handle + platform + timestamp), Inter body

## Page Application

### Events List (`/`)
- `<Navbar />`
- Page header: mono `[ INDEX ]` label, Anton 48px "UPCOMING EVENTS", red `REFRESH DATA →` button
- Underline rule
- `<EventHero />` for next event
- N × `<EventRow />` for subsequent events

### Fight Card (`/events/[eventId]`)
- `<Navbar />`
- Mono breadcrumb: `← EVENTS / UFC 328`
- Event header: date label + Anton 64px event name + countdown on the right
- Underline rule
- `<SectionRule title="MAIN CARD" color="red" meta="N FIGHTS" />` + N × `<FightRow variant="full" />`
- `<SectionRule title="PRELIMS" color="gray" meta="N FIGHTS" />` + N × `<FightRow variant="compact" />`

### Fight Detail (`/events/[eventId]/fights/[fightId]`)
- `<Navbar />`
- Mono breadcrumb: `← UFC 328 / FIGHT 01 — MAIN EVENT · MIDDLEWEIGHT`
- `<HeadToHead />`
- `<AIPredictionSection />`
- `<RecommendedBetsGrid />`
- `<CriticPicksTable />`
- `<TaleOfTheTape />`
- `<SocialFeedGrid />`

### Fighter Profile (`/fighters/[fighterId]`)
- Out of scope for this redesign pass. Apply patterns later: head-to-head-style hero (single fighter), `<TaleOfTheTape />`-style stat panels, `<SectionRule />` for fight history.

### Critics Hub (`/critics`)
- Out of scope for this redesign pass. Apply patterns later: matrix table reusing `<CriticPicksTable />` row styling.

## Implementation Notes

### Files that will change

- `tailwind.config.ts` — extend `colors` with new tokens (`ufc-darker`, `ufc-border-soft`, `ufc-gray-1`, `ufc-gray-2`); add `fontFamily.display`, `fontFamily.mono`, `fontFamily.body`
- `src/app/layout.tsx` — add Google Fonts `<link>` for Anton, JetBrains Mono, Inter
- `src/app/globals.css` — replace existing `.card`/`.card-section`/`.label-text`/`.vs-badge`/`.probability-positive`/`.probability-negative` with new utility classes (`.section-rule`, `.bw-photo`, `.stat-row`, `.fight-row-full`, `.fight-row-compact`, etc.)
- `src/components/Navbar.tsx` — rewrite per `<Navbar />` pattern above
- `src/components/EventCard.tsx` — split into `EventHero.tsx` (next event) and `EventRow.tsx` (others); `page.tsx` decides which to render
- `src/components/CountdownTimer.tsx` — restyle for Anton numerals + mono D/H labels
- `src/components/FightRow.tsx` — rewrite with `variant` prop (`full` | `compact`)
- `src/components/FighterHead2Head.tsx` — rewrite per `<HeadToHead />` pattern
- `src/components/AIPrediction.tsx` — rewrite per `<AIPredictionSection />`
- `src/components/RecommendedBet.tsx` — rewrite as a grid item (rendered inside a new `<RecommendedBetsGrid />` parent)
- `src/components/CriticPicks.tsx` — rewrite per `<CriticPicksTable />`
- `src/components/TaleOfTheTape.tsx` — rewrite per `<TaleOfTheTape />`
- `src/components/SocialFeed.tsx` — rewrite per `<SocialFeedGrid />`
- `src/app/page.tsx` — adjust layout to match new events-list page
- `src/app/events/[eventId]/page.tsx` — adjust layout to match new fight-card page
- `src/app/events/[eventId]/fights/[fightId]/page.tsx` — adjust layout to match new fight-detail page

### New shared components

- `src/components/SectionRule.tsx` — reusable section header (Anton title + colored rule + mono meta)
- `src/components/FighterPhoto.tsx` — wraps `<img>` with the standard B&W filter; used by `<EventHero />`, `<HeadToHead />`, and any future fighter-photo surface

### No data changes

Schema, API routes, scrapers, and Claude analysis are untouched.

## Out of Scope

- Mobile responsive design — desktop-first per existing project spec; mobile is future work.
- Fighter Profile page redesign — patterns will apply later, but not part of this pass.
- Critics Hub page redesign — same reasoning.
- Any animation / motion design beyond simple hover states.
- Rebranding (logo, name, etc.) — wordmark stays as `UFC·BC` pulled from existing branding.
- Live odds integration from sportsbooks — still future work; "recommended bets" remain AI-generated picks.

## Acceptance Criteria

- All three primary pages (events list, fight card, fight detail) render in the brutalist system without any leftover rounded cards, generic gray fills, or default sans-serif body type from the previous design.
- Fighter photos are run through the B&W treatment on every surface they appear.
- Win probabilities (the "main point of this whole thing") are the largest text on every screen they appear on.
- The page passes a "does this look designed?" test: no screen reads as a generic dashboard template.
