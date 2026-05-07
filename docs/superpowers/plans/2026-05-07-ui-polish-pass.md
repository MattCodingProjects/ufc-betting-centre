# UI Polish Pass Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Apply a token-based design system (motion, type, spacing) and three edge-state primitives across the existing brutalist UFC UI, then audit every component and page to use them.

**Architecture:** Tokens added to `tailwind.config.ts` and CSS custom properties in `globals.css`. Three new edge-state components in `src/components/ui/`. A three-sweep audit migrates 14 components, then 7 pages, then verifies cross-cutting (focus, breakpoints, slow network, error states). No new dependencies, no test framework, no API or data changes.

**Tech Stack:** Next.js 16 (Turbopack dev), React 19, Tailwind CSS 3.4, TypeScript 5. Existing fonts: Anton (display), JetBrains Mono (mono), Inter (body). Existing colors: `ufc-{black,dark,red,gold,teal,gray-1,gray-2,border,border-soft}`.

**Source spec:** `docs/superpowers/specs/2026-05-07-ui-polish-pass-design.md`

---

## Conventions for every task

- **Verify-by-compile:** the dev server (`npm run dev`, already running on `http://localhost:3000`) shows TypeScript / Tailwind errors live in its terminal output. After each code change, glance at that output before committing.
- **Verify-by-eye:** every task names a specific URL on `http://localhost:3000` to load and a specific thing to look for. Do not skip this — TypeScript is silent on visual regressions.
- **Phase checkpoints:** at the end of each phase run `npx tsc --noEmit && npm run lint` once. Fix anything that surfaces before starting the next phase.
- **Commits:** one commit per task. Stage only the files the task names. Commit message format: `style(polish): <what>` per the existing branch's style commits.
- **Out of scope reminder:** never restructure a component to apply tokens. If a component genuinely cannot be brought to tokens without restructuring, leave a `// TODO(polish): needs structural refactor — <one-line reason>` comment, commit what you can, and continue. The polish pass does not expand into refactors.

---

## File structure

**Created:**
- `src/components/ui/Skeleton.tsx`
- `src/components/ui/EmptyState.tsx`
- `src/components/ui/ErrorState.tsx`

**Modified (foundation):**
- `tailwind.config.ts` — `theme.extend.fontSize`, `theme.extend.spacing`, `theme.extend.transitionDuration`, `theme.extend.transitionTimingFunction`
- `src/app/globals.css` — `:root` CSS vars for motion, universal `:focus-visible` rule, `@keyframes skeleton`, migrate existing `.mono-label` to use new token

**Modified (component sweep — 14 files):**
- `src/components/{Navbar,SectionRule,FighterPhoto,CountdownTimer,PredictionAccuracy,EventHero,EventRow,FightRow,FighterHead2Head,TaleOfTheTape,AIPrediction,RecommendedBet,CriticPicks,SocialFeed}.tsx`

**Modified (page sweep — 7 files):**
- `src/app/page.tsx`
- `src/app/critics/page.tsx`
- `src/app/fighters/page.tsx`
- `src/app/fighters/[fighterId]/page.tsx`
- `src/app/parlay/page.tsx`
- `src/app/events/[eventId]/page.tsx`
- `src/app/events/[eventId]/fights/[fightId]/page.tsx`

---

## Phase 1 — Foundation tokens

### Task 1: Motion tokens

**Files:**
- Modify: `tailwind.config.ts`
- Modify: `src/app/globals.css`

- [ ] **Step 1: Add motion tokens to Tailwind config**

In `tailwind.config.ts`, inside `theme.extend`, add:

```ts
transitionDuration: {
  tap: "60ms",
  fast: "80ms",
  rare: "160ms",
},
transitionTimingFunction: {
  mech: "linear",
  "out-mech": "cubic-bezier(.2, 0, 0, 1)",
},
```

- [ ] **Step 2: Mirror motion tokens in globals.css**

In `src/app/globals.css`, add a `:root` block at the very top (before `@tailwind base;`):

```css
:root {
  --motion-tap: 60ms;
  --motion-fast: 80ms;
  --motion-rare: 160ms;
  --ease-mech: linear;
  --ease-out-mech: cubic-bezier(.2, 0, 0, 1);
}
```

- [ ] **Step 3: Verify dev server compiled**

Watch the terminal where `npm run dev` is running. Reload `http://localhost:3000/`. The page should render unchanged. No errors in the dev terminal.

- [ ] **Step 4: Commit**

```bash
git add tailwind.config.ts src/app/globals.css
git commit -m "style(polish): add motion tokens (Tailwind + CSS vars)"
```

---

### Task 2: Type scale

**Files:**
- Modify: `tailwind.config.ts`

- [ ] **Step 1: Add fontSize tokens**

In `tailwind.config.ts`, inside `theme.extend`, add:

```ts
fontSize: {
  "display-xl":  ["clamp(56px, 6vw, 96px)",   { lineHeight: "0.9",  letterSpacing: "-1px" }],
  "display-lg":  ["clamp(40px, 4.5vw, 56px)", { lineHeight: "0.95", letterSpacing: "-0.5px" }],
  "display-md":  ["28px", { lineHeight: "1",    letterSpacing: "-0.3px" }],
  "display-sm":  ["20px", { lineHeight: "1",    letterSpacing: "-0.2px" }],
  "label-md":    ["12px", { lineHeight: "1.4",  letterSpacing: "2px" }],
  "label-sm":    ["10px", { lineHeight: "1.4",  letterSpacing: "2px" }],
  "body-lg":     ["16px", { lineHeight: "1.5" }],
  "body":        ["14px", { lineHeight: "1.5" }],
  "body-sm":     ["12px", { lineHeight: "1.45" }],
  "mono-data":   ["13px", { lineHeight: "1.4" }],
},
```

- [ ] **Step 2: Verify dev server compiled**

Reload `http://localhost:3000/`. Page renders unchanged (existing classes weren't touched).

- [ ] **Step 3: Commit**

```bash
git add tailwind.config.ts
git commit -m "style(polish): add type scale tokens"
```

---

### Task 3: Spacing scale

**Files:**
- Modify: `tailwind.config.ts`

- [ ] **Step 1: Add spacing tokens**

In `tailwind.config.ts`, inside `theme.extend`, add:

```ts
spacing: {
  "0":  "0px",
  "1":  "4px",
  "2":  "8px",
  "3":  "12px",
  "4":  "16px",
  "6":  "24px",
  "8":  "32px",
  "12": "48px",
  "16": "64px",
  "24": "96px",
},
```

This *overrides* Tailwind's defaults inside the project. Tailwind only resolves the keys you list when you extend `spacing`, but Tailwind 3.4's `extend` merges. The omitted defaults (`5`, `7`, `9`, `10`, `11`, etc.) remain available. The deliberate restraint comes via PR review, not by stripping them at build time.

- [ ] **Step 2: Verify dev server compiled**

Reload `http://localhost:3000/`. Page renders unchanged.

- [ ] **Step 3: Commit**

```bash
git add tailwind.config.ts
git commit -m "style(polish): add spacing scale tokens"
```

---

### Task 4: Universal focus ring + skeleton keyframe + .mono-label migration

**Files:**
- Modify: `src/app/globals.css`

- [ ] **Step 1: Add universal `:focus-visible` rule**

In `src/app/globals.css`, inside `@layer base`, add (after the existing `body` rule):

```css
*:focus-visible {
  outline: 2px solid theme("colors.ufc.teal");
  outline-offset: 0;
  border-radius: 0;
}
```

- [ ] **Step 2: Add skeleton keyframe**

At the very end of `src/app/globals.css` (outside any `@layer`), add:

```css
@keyframes skeleton {
  0%   { background-position: -200% 0; }
  100% { background-position:  200% 0; }
}
```

- [ ] **Step 3: Migrate `.mono-label` to use the token**

In `src/app/globals.css`, in the existing `@layer components` block, replace the `.mono-label` rule with:

```css
.mono-label {
  @apply font-mono text-label-sm uppercase text-ufc-gray-2;
}
```

(removes the inline `text-[10px]` and `tracking-[2px]` — those are now baked into the `text-label-sm` token).

- [ ] **Step 4: Verify dev server + tab the homepage**

Reload `http://localhost:3000/`. Page renders unchanged. Press Tab repeatedly — every focusable element (links, buttons) should now show a 2px teal outline with no rounding.

- [ ] **Step 5: Commit**

```bash
git add src/app/globals.css
git commit -m "style(polish): focus ring, skeleton keyframe, mono-label uses token"
```

---

### Phase 1 checkpoint

- [ ] Run typecheck + lint:

```bash
npx tsc --noEmit && npm run lint
```

Expected: no errors. Fix anything that surfaces before starting Phase 2.

---

## Phase 2 — Edge-state primitives

### Task 5: Skeleton component

**Files:**
- Create: `src/components/ui/Skeleton.tsx`

- [ ] **Step 1: Write the component**

Create `src/components/ui/Skeleton.tsx`:

```tsx
type SkeletonKind = "row" | "card" | "tile";

interface SkeletonProps {
  kind?: SkeletonKind;
  count?: number;
}

const SHIMMER =
  "bg-[linear-gradient(90deg,#1f1f1f_0%,#333_50%,#1f1f1f_100%)] bg-[length:200%_100%] animate-[skeleton_1.4s_linear_infinite]";

const SHAPES: Record<SkeletonKind, string> = {
  row:  `h-[14px] w-full ${SHIMMER}`,
  card: `h-[120px] w-full border border-ufc-border-soft p-4 ${SHIMMER}`,
  tile: `aspect-[3/4] w-full ${SHIMMER}`,
};

export function Skeleton({ kind = "row", count = 3 }: SkeletonProps) {
  return (
    <div className="flex flex-col gap-2" aria-busy="true" aria-live="polite">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className={SHAPES[kind]} />
      ))}
    </div>
  );
}
```

- [ ] **Step 2: Verify by temporarily importing on the homepage**

Temporarily add this to the top of `src/app/page.tsx`'s default export return (we'll remove it after verifying):

```tsx
import { Skeleton } from "@/components/ui/Skeleton";

// inside the JSX, very top:
<div className="p-8 border border-ufc-red"><Skeleton kind="card" count={2} /></div>
```

Reload `http://localhost:3000/`. You should see two card-shaped shimmering placeholders with the gradient sliding left-to-right at ~1.4s.

- [ ] **Step 3: Remove the temporary import**

Revert the homepage change. Confirm `http://localhost:3000/` looks exactly as before.

- [ ] **Step 4: Commit**

```bash
git add src/components/ui/Skeleton.tsx
git commit -m "style(polish): add Skeleton primitive"
```

---

### Task 6: EmptyState component

**Files:**
- Create: `src/components/ui/EmptyState.tsx`

- [ ] **Step 1: Write the component**

Create `src/components/ui/EmptyState.tsx`:

```tsx
import type { ReactNode } from "react";

interface EmptyStateProps {
  label: string;
  title: string;
  body?: string;
  cta?: ReactNode;
}

export function EmptyState({ label, title, body, cta }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center text-center min-h-[240px] py-12 px-6">
      <div className="text-label-md text-ufc-red font-mono mb-3">{label}</div>
      <h2 className="font-display text-display-md text-white mb-3">{title}</h2>
      {body && <p className="text-body-sm text-ufc-gray-1 max-w-md mb-6">{body}</p>}
      {cta}
    </div>
  );
}
```

- [ ] **Step 2: Verify by temporarily rendering on the homepage**

Temporarily replace the homepage body (`src/app/page.tsx`) return with just:

```tsx
import { EmptyState } from "@/components/ui/EmptyState";
export default function Home() {
  return <EmptyState label="NO PREDICTIONS YET" title="Empty state preview" body="This is the body copy in body-sm gray." />;
}
```

Reload `http://localhost:3000/`. Verify: red mono label up top, large display title, gray body, all centered.

- [ ] **Step 3: Revert the homepage**

`git checkout -- src/app/page.tsx` to restore. Confirm homepage renders normally.

- [ ] **Step 4: Commit**

```bash
git add src/components/ui/EmptyState.tsx
git commit -m "style(polish): add EmptyState primitive"
```

---

### Task 7: ErrorState component

**Files:**
- Create: `src/components/ui/ErrorState.tsx`

- [ ] **Step 1: Write the component**

Create `src/components/ui/ErrorState.tsx`:

```tsx
"use client";

interface ErrorStateProps {
  title: string;
  body?: string;
  retry?: () => void;
}

export function ErrorState({ title, body, retry }: ErrorStateProps) {
  return (
    <div className="border-2 border-ufc-red p-6 max-w-2xl mx-auto">
      <div className="text-label-md text-ufc-red font-mono mb-2">FIGHT STOPPED</div>
      <h3 className="font-display text-display-sm text-white mb-2">{title}</h3>
      {body && <p className="text-body-sm text-ufc-gray-1 mb-4">{body}</p>}
      {retry && (
        <button
          type="button"
          onClick={retry}
          className="font-mono text-label-md uppercase bg-ufc-black border border-white text-white px-4 py-2 transition-all duration-fast ease-mech hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-[2px_2px_0_white] active:translate-x-0 active:translate-y-0 active:shadow-none active:duration-tap"
        >
          Run It Back
        </button>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Verify by temporarily rendering on the homepage**

Temporarily replace `src/app/page.tsx` return with:

```tsx
"use client";
import { ErrorState } from "@/components/ui/ErrorState";
export default function Home() {
  return <ErrorState title="Couldn't load events" body="API returned 500. Check the dev server log." retry={() => alert("retry")} />;
}
```

Reload `http://localhost:3000/`. Verify: red border, red mono "FIGHT STOPPED" label, display title, body, snappy "Run It Back" button. Hover the button — it offsets up-left with a hard white shadow. Click it — alert appears, button snaps back.

- [ ] **Step 3: Revert the homepage**

`git checkout -- src/app/page.tsx`. Confirm homepage renders normally.

- [ ] **Step 4: Commit**

```bash
git add src/components/ui/ErrorState.tsx
git commit -m "style(polish): add ErrorState primitive"
```

---

### Phase 2 checkpoint

- [ ] Run typecheck + lint:

```bash
npx tsc --noEmit && npm run lint
```

Expected: no errors.

---

## Phase 3 — Component sweep (Sweep 1)

### Sweep recipe (applies to every Phase 3 task)

For each component file, do this once and only this:

1. **Replace ad-hoc font sizes with type tokens.** Find every `text-[Npx]`, every `text-xs/sm/base/lg/xl`, and map to the right token from Phase 1 Task 2 (display-xl/lg/md/sm, label-md/sm, body-lg/body/body-sm, mono-data). Pick the closest token; do not invent intermediate sizes.
2. **Replace ad-hoc spacing with the spacing scale.** Find every `p-[Npx]`, `m-[Npx]`, `gap-[Npx]`, `space-x-[Npx]`. Map to the spacing scale (4/8/12/16/24/32/48/64/96 → `p-1/p-2/p-3/p-4/p-6/p-8/p-12/p-16/p-24`). Pick the closest token.
3. **Replace ad-hoc transitions with motion tokens.** Find every `transition-* duration-[Nms]` or inline `style={{ transition: "..." }}`. Use `duration-fast`, `ease-mech` (or `ease-out-mech` if a curve is required). Skip `.bw-photo` / `.color-photo` rules in `globals.css` — those stay 250ms ease-out.
4. **Add hover/focus/press recipes to interactive surfaces.** For every `<button>`, `<Link>`, `<a>`, or element with `onClick` in this file, apply:
   - **Button recipe:** add `transition-all duration-fast ease-mech hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-[2px_2px_0_currentColor] active:translate-x-0 active:translate-y-0 active:shadow-none active:duration-tap`
   - **Card/row recipe (clickable rows or cards):** add `transition-colors duration-fast ease-mech hover:border-ufc-red` (use `hover:border-ufc-gold` on bet cards, `hover:border-ufc-teal` on winner-marked cards)
   - **Link recipe (text links):** add `hover:underline hover:underline-offset-4`
   - **Focus is universal** (Phase 1 Task 4) — do not add per-element focus rings unless the universal one is invisible against the element's background, in which case override with the same teal outline at offset 0.
5. **Do not change component props, structure, or behavior.** Only `className` and inline `style` properties may change. If a token can't be applied without structural change, add `// TODO(polish): needs structural refactor — <one-line reason>` and move on.

---

### Task 8: Navbar

**Files:**
- Modify: `src/components/Navbar.tsx`

- [ ] **Step 1: Apply sweep recipe**

Open `src/components/Navbar.tsx`. Apply steps 1–4 of the sweep recipe. Specific things to expect:
- Navigation `<Link>` elements get the link recipe.
- The `PredictionAccuracy` accuracy badge sits in the navbar — leave its component alone (it gets its own task), but ensure the navbar wrapper around it uses spacing-scale gaps.

- [ ] **Step 2: Verify in browser**

Reload `http://localhost:3000/`. The navbar renders. Hover each link — underline at 4px offset. Tab through — teal focus ring on each link. No layout shift.

- [ ] **Step 3: Commit**

```bash
git add src/components/Navbar.tsx
git commit -m "style(polish): migrate Navbar to tokens + add interaction states"
```

---

### Task 9: SectionRule

**Files:**
- Modify: `src/components/SectionRule.tsx`

- [ ] **Step 1: Apply sweep recipe**

Apply steps 1–3 (no interactive surfaces in `SectionRule`). Confirm any `mt-9` / `mb-4` lines in this component align with the vertical-rhythm convention (`mt-8 mb-4` for section dividers).

- [ ] **Step 2: Verify in browser**

Reload `http://localhost:3000/`. Section rules on the events list look unchanged in shape. Compare against the previous render — the only visible diff is at most a 4px tightening (mt-9 → mt-8) above each section.

- [ ] **Step 3: Commit**

```bash
git add src/components/SectionRule.tsx
git commit -m "style(polish): migrate SectionRule to tokens"
```

---

### Task 10: FighterPhoto

**Files:**
- Modify: `src/components/FighterPhoto.tsx`

- [ ] **Step 1: Apply sweep recipe**

Apply steps 1–3. **Do not change** the existing `.bw-photo` 250ms hover transition (per spec — visual effect on content, not interaction motion). The wrapper around `FighterPhoto` may have ad-hoc spacing — convert to scale.

- [ ] **Step 2: Verify in browser**

Reload `http://localhost:3000/fighters`. Hover a fighter tile — color-fade hover still works at 250ms. Tab into the page — focus ring on tiles if they're focusable.

- [ ] **Step 3: Commit**

```bash
git add src/components/FighterPhoto.tsx
git commit -m "style(polish): migrate FighterPhoto wrapper to tokens"
```

---

### Task 11: CountdownTimer

**Files:**
- Modify: `src/components/CountdownTimer.tsx`

- [ ] **Step 1: Apply sweep recipe**

Apply steps 1–3 (no interactive surfaces). Likely candidates: `text-[Npx]` for the digit display.

- [ ] **Step 2: Verify in browser**

Reload `http://localhost:3000/`. Countdown still renders, ticks once a second, sizing unchanged.

- [ ] **Step 3: Commit**

```bash
git add src/components/CountdownTimer.tsx
git commit -m "style(polish): migrate CountdownTimer to tokens"
```

---

### Task 12: PredictionAccuracy

**Files:**
- Modify: `src/components/PredictionAccuracy.tsx`

- [ ] **Step 1: Apply sweep recipe**

Apply steps 1–3. The accuracy banner has color-coded thresholds — leave the threshold logic alone, only migrate sizing/spacing/transitions.

- [ ] **Step 2: Verify in browser**

Reload `http://localhost:3000/`. Accuracy banner renders, percentage and color match prior state.

- [ ] **Step 3: Commit**

```bash
git add src/components/PredictionAccuracy.tsx
git commit -m "style(polish): migrate PredictionAccuracy to tokens"
```

---

### Task 13: EventHero

**Files:**
- Modify: `src/components/EventHero.tsx`

- [ ] **Step 1: Apply sweep recipe**

Apply steps 1–4. The event title is a candidate for `text-display-xl` (or `text-display-lg` — pick by current pixel size). The whole hero block is likely a `<Link>` — apply the card recipe (border-color hover) since the whole block is clickable.

- [ ] **Step 2: Verify in browser**

Reload `http://localhost:3000/`. Hero block renders. Hover it — border shifts to red. Tab to it — teal ring around the block.

- [ ] **Step 3: Commit**

```bash
git add src/components/EventHero.tsx
git commit -m "style(polish): migrate EventHero to tokens + add hover state"
```

---

### Task 14: EventRow

**Files:**
- Modify: `src/components/EventRow.tsx`

- [ ] **Step 1: Apply sweep recipe**

Apply steps 1–4. Each row is clickable → card recipe.

- [ ] **Step 2: Verify in browser**

Reload `http://localhost:3000/`. Hover each event row — border shifts to red. Tab through — teal ring on each row.

- [ ] **Step 3: Commit**

```bash
git add src/components/EventRow.tsx
git commit -m "style(polish): migrate EventRow to tokens + add hover state"
```

---

### Task 15: FightRow

**Files:**
- Modify: `src/components/FightRow.tsx`

- [ ] **Step 1: Apply sweep recipe**

Apply steps 1–4. Each row is clickable → card recipe. Note: this component has `full` and `compact` variants (per recent commits) — apply the recipe to both.

- [ ] **Step 2: Verify in browser**

Reload `http://localhost:3000/events/1`. Hover each fight row — border shifts to red. Tab through.

- [ ] **Step 3: Commit**

```bash
git add src/components/FightRow.tsx
git commit -m "style(polish): migrate FightRow to tokens + add hover state"
```

---

### Task 16: FighterHead2Head

**Files:**
- Modify: `src/components/FighterHead2Head.tsx`

- [ ] **Step 1: Apply sweep recipe**

Apply steps 1–3. This component already has the in-color/B&W favored-fighter logic — do not touch it.

- [ ] **Step 2: Verify in browser**

Find a fight detail page URL: open `http://localhost:3000/api/events/1` in another tab to find a fight ID, then load `http://localhost:3000/events/1/fights/<fightId>`. The head-to-head block renders, favored fighter still in color, underdog still B&W.

- [ ] **Step 3: Commit**

```bash
git add src/components/FighterHead2Head.tsx
git commit -m "style(polish): migrate FighterHead2Head to tokens"
```

---

### Task 17: TaleOfTheTape

**Files:**
- Modify: `src/components/TaleOfTheTape.tsx`

- [ ] **Step 1: Apply sweep recipe**

Apply steps 1–3. Stat numbers should use `text-mono-data` (gives `tabular-nums` automatically — verify by reading `globals.css` `.stat-row` rule, which already declares `font-mono text-[13px]`; replace with `font-mono text-mono-data tabular-nums`).

- [ ] **Step 2: Verify in browser**

Load any fight detail page. Tale of the Tape renders. Stat columns no longer jitter when one row's number is wider than another's (e.g., "100" vs "85").

- [ ] **Step 3: Commit**

```bash
git add src/components/TaleOfTheTape.tsx src/app/globals.css
git commit -m "style(polish): TaleOfTheTape uses mono-data + tabular-nums"
```

---

### Task 18: AIPrediction

**Files:**
- Modify: `src/components/AIPrediction.tsx`

- [ ] **Step 1: Apply sweep recipe**

Apply steps 1–3. The teal pick callout (per recent commits) should already use `ufc-teal` — leave the color, only migrate sizing/spacing.

- [ ] **Step 2: Verify in browser**

Load any fight detail page. AIPrediction block renders, teal pick callout intact.

- [ ] **Step 3: Commit**

```bash
git add src/components/AIPrediction.tsx
git commit -m "style(polish): migrate AIPrediction to tokens"
```

---

### Task 19: RecommendedBet

**Files:**
- Modify: `src/components/RecommendedBet.tsx`

- [ ] **Step 1: Apply sweep recipe**

Apply steps 1–4. This is the 3-column bet grid (per recent commits). If individual bet cards are clickable, apply the card recipe with `hover:border-ufc-gold` (gold = bet semantic).

- [ ] **Step 2: Verify in browser**

Load any fight detail page. RecommendedBet block renders. Hover each bet card — border shifts to gold (if cards are interactive).

- [ ] **Step 3: Commit**

```bash
git add src/components/RecommendedBet.tsx
git commit -m "style(polish): migrate RecommendedBet to tokens + add bet-gold hover"
```

---

### Task 20: CriticPicks

**Files:**
- Modify: `src/components/CriticPicks.tsx`

- [ ] **Step 1: Apply sweep recipe**

Apply steps 1–3. This is the brutalist table per recent commits. Cells with stat data → `text-mono-data tabular-nums`.

- [ ] **Step 2: Verify in browser**

Load `http://localhost:3000/critics`. Table renders, columns no longer jitter.

- [ ] **Step 3: Commit**

```bash
git add src/components/CriticPicks.tsx
git commit -m "style(polish): migrate CriticPicks to tokens + tabular-nums"
```

---

### Task 21: SocialFeed

**Files:**
- Modify: `src/components/SocialFeed.tsx`

- [ ] **Step 1: Apply sweep recipe**

Apply steps 1–4. Two-column post grid (per recent commits). External links to platforms get the link recipe.

- [ ] **Step 2: Verify in browser**

Load any fight detail page that has social posts. SocialFeed renders, hover an external link — underline appears at 4px offset.

- [ ] **Step 3: Commit**

```bash
git add src/components/SocialFeed.tsx
git commit -m "style(polish): migrate SocialFeed to tokens + add link hover"
```

---

### Phase 3 checkpoint

- [ ] Run typecheck + lint:

```bash
npx tsc --noEmit && npm run lint
```

Expected: no errors. Fix anything that surfaces.

- [ ] Walk every page once, observing for regressions:

```
http://localhost:3000/
http://localhost:3000/critics
http://localhost:3000/fighters
http://localhost:3000/parlay
http://localhost:3000/events/1
http://localhost:3000/events/1/fights/<any fight id>
http://localhost:3000/fighters/1
```

Each page should look essentially as before but tighter. No visible layout breaks.

---

## Phase 4 — Page sweep (Sweep 2)

### Page sweep recipe (applies to every Phase 4 task)

For each page file:

1. **Find the loading branch.** The page either uses `useEffect` + `useState` (client component) or a server-component pattern. Wherever the data is "not yet loaded" (typical pattern: a `loading` boolean true while the fetch is pending, or a server component that streams), replace the existing placeholder (likely a `<div>No events loaded yet</div>` or similar) with the appropriate `<Skeleton kind="..." count={...} />`.
2. **Find the empty branch.** Wherever the page renders something like "No data" / "No predictions yet" when an array is empty, replace with `<EmptyState label=... title=... body=... />`. Microcopy for each page is given in its task.
3. **Find or add the error branch.** If the page already has try/catch + an error state, replace it with `<ErrorState title=... body=... retry={...} />`. If it doesn't have an error branch, add one: wrap the data-fetch with try/catch (or add an `error` state alongside `loading`); on failure, render `<ErrorState ... retry={refetch} />` where `refetch` re-runs the fetch.
4. **Apply Phase 3 sweep steps 1–4** to any inline component code in the page file.

---

### Task 22: Home page (`src/app/page.tsx`)

**Files:**
- Modify: `src/app/page.tsx`

- [ ] **Step 1: Apply page sweep recipe**

Microcopy:
- **Loading:** `<Skeleton kind="card" count={3} />` (the events list).
- **Empty:** `label="NO EVENTS"`, `title="The card hasn't dropped"`, `body="Pull the latest scrape from the Refresh button to populate."`.
- **Error:** `title="Couldn't load events"`, `body="The events API returned an error. Check the dev server log."`, `retry={() => fetchEvents()}` (or however the page re-runs its fetch).

- [ ] **Step 2: Verify the success path**

Reload `http://localhost:3000/`. Events list renders normally (most common path).

- [ ] **Step 3: Verify the loading path**

In Chrome DevTools → Network → Throttling → Slow 3G → reload. The Skeleton renders for several seconds before the events appear.

- [ ] **Step 4: Commit**

```bash
git add src/app/page.tsx
git commit -m "style(polish): home page uses Skeleton/EmptyState/ErrorState"
```

---

### Task 23: Critics page (`src/app/critics/page.tsx`)

**Files:**
- Modify: `src/app/critics/page.tsx`

- [ ] **Step 1: Apply page sweep recipe**

Microcopy:
- **Loading:** `<Skeleton kind="row" count={5} />` (the prediction matrix rows).
- **Empty:** `label="NO CRITIC PREDICTIONS YET"`, `title="The roster is empty"`, `body="Run the analysis pipeline to populate predictions for the next event."`.
- **Error:** `title="Couldn't load critics"`, `body="The predictions API returned an error."`, `retry`.

- [ ] **Step 2: Verify in browser**

Reload `http://localhost:3000/critics`. Page renders. Throttle to slow 3G — Skeleton shows. Hard-refresh — restored.

- [ ] **Step 3: Commit**

```bash
git add src/app/critics/page.tsx
git commit -m "style(polish): critics page uses Skeleton/EmptyState/ErrorState"
```

---

### Task 24: Fighters list (`src/app/fighters/page.tsx`)

**Files:**
- Modify: `src/app/fighters/page.tsx`

- [ ] **Step 1: Apply page sweep recipe**

Microcopy:
- **Loading:** `<Skeleton kind="tile" count={12} />` in a grid wrapper that matches the actual fighters grid layout.
- **Empty:** `label="NO FIGHTERS"`, `title="No fighters in the database"`, `body="Run the fighter scraper to populate."`.
- **Error:** `title="Couldn't load fighters"`, `body="The fighters API returned an error."`, `retry`.

- [ ] **Step 2: Verify in browser**

Reload `http://localhost:3000/fighters`. Page renders.

- [ ] **Step 3: Commit**

```bash
git add src/app/fighters/page.tsx
git commit -m "style(polish): fighters list page uses Skeleton/EmptyState/ErrorState"
```

---

### Task 25: Fighter detail (`src/app/fighters/[fighterId]/page.tsx`)

**Files:**
- Modify: `src/app/fighters/[fighterId]/page.tsx`

- [ ] **Step 1: Apply page sweep recipe**

Microcopy:
- **Loading:** `<Skeleton kind="card" count={1} />` for the head block, then `<Skeleton kind="row" count={6} />` for the stats.
- **Empty (fighter not found):** `label="NO FIGHTER"`, `title="That fighter isn't in the database"`, `body="They may need to be scraped, or the URL is wrong."`.
- **Error:** `title="Couldn't load fighter"`, `body="The fighter API returned an error."`, `retry`.

- [ ] **Step 2: Verify in browser**

Reload `http://localhost:3000/fighters/1`. Page renders.

- [ ] **Step 3: Commit**

```bash
git add src/app/fighters/[fighterId]/page.tsx
git commit -m "style(polish): fighter detail page uses Skeleton/EmptyState/ErrorState"
```

---

### Task 26: Parlay (`src/app/parlay/page.tsx`)

**Files:**
- Modify: `src/app/parlay/page.tsx`

- [ ] **Step 1: Apply page sweep recipe**

Microcopy:
- **Loading:** `<Skeleton kind="row" count={8} />` for the parlay options.
- **Empty (no options):** `label="NO BETS AVAILABLE"`, `title="The book hasn't opened"`, `body="Run the analysis pipeline to populate parlay options."`.
- **Error:** `title="Couldn't load parlay options"`, `body="The parlay API returned an error."`, `retry`.

- [ ] **Step 2: Verify in browser**

Reload `http://localhost:3000/parlay`. Page renders, parlay builder works.

- [ ] **Step 3: Commit**

```bash
git add src/app/parlay/page.tsx
git commit -m "style(polish): parlay page uses Skeleton/EmptyState/ErrorState"
```

---

### Task 27: Event detail (`src/app/events/[eventId]/page.tsx`)

**Files:**
- Modify: `src/app/events/[eventId]/page.tsx`

- [ ] **Step 1: Apply page sweep recipe**

Microcopy:
- **Loading:** `<Skeleton kind="card" count={1} />` for the hero, then `<Skeleton kind="row" count={5} />` for the fight card.
- **Empty (event not found):** `label="NO EVENT"`, `title="That event isn't in the database"`, `body="It may not have been scraped yet, or the ID is wrong."`.
- **Error:** `title="Couldn't load event"`, `body="The event API returned an error."`, `retry`.

- [ ] **Step 2: Verify in browser**

Reload `http://localhost:3000/events/1`. Page renders.

- [ ] **Step 3: Commit**

```bash
git add src/app/events/[eventId]/page.tsx
git commit -m "style(polish): event detail page uses Skeleton/EmptyState/ErrorState"
```

---

### Task 28: Fight detail (`src/app/events/[eventId]/fights/[fightId]/page.tsx`)

**Files:**
- Modify: `src/app/events/[eventId]/fights/[fightId]/page.tsx`

- [ ] **Step 1: Apply page sweep recipe**

Microcopy:
- **Loading:** `<Skeleton kind="card" count={1} />` for head-to-head, then `<Skeleton kind="row" count={8} />` for the rest.
- **Empty (fight not found):** `label="NO FIGHT"`, `title="That fight isn't in the database"`, `body="It may not have been scraped yet, or the ID is wrong."`.
- **Error:** `title="Couldn't load fight"`, `body="The fight API returned an error."`, `retry`.

- [ ] **Step 2: Verify in browser**

Find a real fight ID via `http://localhost:3000/api/events/1`, then load `http://localhost:3000/events/1/fights/<id>`. Page renders.

- [ ] **Step 3: Commit**

```bash
git add src/app/events/[eventId]/fights/[fightId]/page.tsx
git commit -m "style(polish): fight detail page uses Skeleton/EmptyState/ErrorState"
```

---

### Phase 4 checkpoint

- [ ] Run typecheck + lint:

```bash
npx tsc --noEmit && npm run lint
```

Expected: no errors.

---

## Phase 5 — Cross-cutting verification (Sweep 3)

These tasks do not modify code unless they reveal bugs. Each is a verification pass; if a defect surfaces, fix it inline (and commit the fix), then continue.

### Task 29: Tab-key audit

- [ ] **Step 1: Tab through every page**

For each URL in this list, click the address bar, then press Tab repeatedly until focus wraps:

```
http://localhost:3000/
http://localhost:3000/critics
http://localhost:3000/fighters
http://localhost:3000/parlay
http://localhost:3000/events/1
http://localhost:3000/events/1/fights/<any fight id>
http://localhost:3000/fighters/1
```

For each Tab stop, verify:
- A 2px teal outline appears around the focused element.
- The outline does not cause layout shift (page contents do not jump).
- The outline is visible — i.e., not hidden behind another element or rendered against a teal background.

- [ ] **Step 2: If any element fails, fix and commit**

If a focus ring is invisible because the element has a teal-ish background, override the universal rule on that element with a contrasting color (likely white) at the same 2px / offset 0 / no rounding. Add the override to the offending component file. Commit:

```bash
git add <component file>
git commit -m "style(polish): focus-ring override for <component>"
```

If no fixes needed, no commit.

---

### Task 30: Breakpoint audit

- [ ] **Step 1: Resize at three widths**

Use Chrome DevTools' device toolbar (Cmd-Shift-M). For each width — 375, 768, 1280 — load each URL from Task 29 and verify:
- No horizontal scrollbar.
- Spacing between sections looks proportional (not crammed, not gappy).
- Display text scales (the `clamp()` rules in `text-display-xl` / `text-display-lg` should make the title shrink on mobile).

- [ ] **Step 2: If any page breaks, fix and commit**

If a page horizontally scrolls or a layout breaks, find the offending element (likely an `min-w-` or fixed `w-[...]` that's larger than mobile). Convert to a responsive width (e.g., `w-full sm:w-[400px]`). Commit each fix:

```bash
git add <file>
git commit -m "style(polish): responsive fix for <element> at mobile"
```

---

### Task 31: Slow-network audit (Skeleton verification)

- [ ] **Step 1: Throttle to Slow 3G**

DevTools → Network → Throttling → Slow 3G. Then load each URL from Task 29. For each, verify:
- The Skeleton renders for at least a second before content appears.
- The Skeleton shape roughly matches what comes in (rows for row data, cards for card data, tiles for tile grids).
- The Skeleton's gradient slides left-to-right at ~1.4s.

- [ ] **Step 2: If a Skeleton kind is wrong, fix and commit**

If a page's Skeleton looks visibly nothing like the loaded content, change `kind` or `count` on that page's `<Skeleton>` and commit:

```bash
git add <page file>
git commit -m "style(polish): tune Skeleton shape on <page>"
```

- [ ] **Step 3: Reset throttling**

DevTools → Network → Throttling → No throttling.

---

### Task 32: API-failure audit (ErrorState verification)

- [ ] **Step 1: Disable the events API temporarily**

Rename `src/app/api/events/route.ts` → `src/app/api/events/route.ts.bak`:

```bash
mv src/app/api/events/route.ts src/app/api/events/route.ts.bak
```

The dev server will hot-reload. Reload `http://localhost:3000/`. Verify the ErrorState renders: red bordered block, "FIGHT STOPPED" label, the title from Task 22, body, "Run It Back" button.

- [ ] **Step 2: Test the retry button**

Restore the API:

```bash
mv src/app/api/events/route.ts.bak src/app/api/events/route.ts
```

Click "Run It Back" in the still-open browser. The events list should now load.

- [ ] **Step 3: Repeat for one more API**

Repeat steps 1–2 for `src/app/api/predictions/[eventId]/route.ts` against the critics page (`http://localhost:3000/critics`). Confirm the ErrorState appears, then retry recovers it.

- [ ] **Step 4: If any retry fails, fix the page**

If a "Run It Back" button doesn't actually re-run the fetch, fix the `retry` handler in that page file. Commit:

```bash
git add <page file>
git commit -m "fix(polish): wire retry handler on <page>"
```

- [ ] **Step 5: Confirm all renamed files are restored**

```bash
git status --short
```

Expected: only your committed changes show. No `.bak` files. If a `.bak` survives, restore it:

```bash
mv <file>.bak <file>
```

---

## Final wrap-up

- [ ] **Final checkpoint:**

```bash
npx tsc --noEmit && npm run lint && npm run build
```

Expected: typecheck passes, lint passes, production build succeeds. Fix anything that surfaces.

- [ ] **Confirm commits stage cleanly:**

```bash
git log --oneline ui/brutalist-redesign ^main
```

You should see ~28 polish commits on the branch (give or take a handful for fixes during Phase 5). Each commit message starts with `style(polish):` or `fix(polish):`.

- [ ] **Done.** The branch is ready to PR (or to keep iterating before PR — that's a user decision, not a plan task).
