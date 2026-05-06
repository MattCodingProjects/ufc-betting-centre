# UI Polish Pass — Design Spec

**Date:** 2026-05-07
**Branch:** `ui/brutalist-redesign`
**Goal:** Refine the existing brutalist UFC system through a discipline-first token sweep. The look is right; the application is uneven. This spec defines the tokens that lock the system, the primitives that handle edge states, and the audit pass that applies both across the codebase.

## Scope

**In scope (selected by user during brainstorm):**
- Motion & feedback discipline (hover / press / focus across all interactive surfaces)
- Typography rhythm (locked type scale, line-heights, letter-spacing tiers)
- Spacing & layout discipline (locked spacing scale, vertical rhythm conventions)
- Edge states (skeleton, empty, error primitives)

**Out of scope (deliberately rejected by user):**
- New brutalist accent moments (corner brackets, frame edges, marquees) — current accent level is correct
- Color application rule changes — current red/gold/teal usage is correct

## Motion personality

**Direction: Snappy / mechanical** (chosen over considered/smooth).

Hard, instant transitions. Position offsets and hard shadows on hover. No blur, no soft elevation. The interaction motion reads as aggressive and decisive — matches the UFC aesthetic. The single existing exception is the fighter-photo color/scale treatment, which stays at 250ms ease-out because it is a *visual effect on content*, not interaction motion. Different rule, deliberately preserved.

---

## 1. Implementation surface

Tokens live in two places, no new framework.

| Where | What |
|---|---|
| `tailwind.config.ts` (`theme.extend`) | `fontSize` (type scale), `spacing` (spacing scale), `transitionDuration` and `transitionTimingFunction` (motion tokens). Existing `colors` and `fontFamily` are unchanged. |
| `src/app/globals.css` (`:root`) | CSS custom properties mirroring motion tokens (`--motion-fast`, `--motion-tap`, `--ease-mech`, `--ease-out-mech`) so plain CSS keyframe blocks (e.g. skeleton shimmer) and Tailwind utilities both read the same source. |
| `src/components/ui/` (new directory) | Three new edge-state primitives: `Skeleton.tsx`, `EmptyState.tsx`, `ErrorState.tsx`. The only new components in this pass. |

No new dependency. No new build step. No directory restructure beyond `src/components/ui/`.

## 2. Motion tokens

### Durations
```
--motion-tap     60ms     /* press / active */
--motion-fast    80ms     /* default hover, focus */
--motion-rare    160ms    /* reserved for non-interaction transitions, used sparingly */
```

### Easings
```
--ease-mech       linear                          /* default */
--ease-out-mech   cubic-bezier(.2, 0, 0, 1)       /* decisive but not robotic */
```

### Interaction recipes

| Surface | Hover | Active | Focus |
|---|---|---|---|
| Button | `transform: translate(-2px, -2px)` + `box-shadow: 2px 2px 0 currentColor` | `transform: translate(0,0)`, shadow removed, duration `--motion-tap` | Teal outline |
| Card / row | `border-color` shifts to accent (red default; gold on bet cards; teal on winner cards). No transform. | n/a | Teal outline |
| Text link | `text-decoration: underline; text-underline-offset: 4px;` appears | n/a | Teal outline |

### Focus ring (universal)
```
outline: 2px solid #4ecdc4;   /* ufc-teal */
outline-offset: 0;
border-radius: 0;             /* brutalist — no rounding */
```

Applies to every focusable element. Implemented as a single global `:focus-visible` rule in `globals.css`, then explicitly removed and re-applied where individual components need a different background to keep the ring visible.

### Existing fighter-photo treatment — preserved
The 250ms ease-out hover that swaps grayscale → color and scales fighter photos is **not changed**. It is a content visual effect, not interaction motion, and lives in the existing `.bw-photo` rule.

## 3. Type scale

All sizes locked. Tailwind class names in parentheses.

| Token | Family | Size | Line-height | Tracking | Use |
|---|---|---|---|---|---|
| `text-display-xl` | Anton | `clamp(56px, 6vw, 96px)` | 0.9 | -1px | Event hero (next-event banner) |
| `text-display-lg` | Anton | `clamp(40px, 4.5vw, 56px)` | 0.95 | -0.5px | Page H1 |
| `text-display-md` | Anton | 28px | 1 | -0.3px | Card titles, fight names |
| `text-display-sm` | Anton | 20px | 1 | -0.2px | Sub-titles, tile labels |
| `text-label-md` | JetBrains Mono | 12px | 1.4 | 2px (uppercase) | Section labels |
| `text-label-sm` | JetBrains Mono | 10px | 1.4 | 2px (uppercase) | Existing `.mono-label` content |
| `text-body-lg` | Inter | 16px | 1.5 | 0 | Paragraphs |
| `text-body` | Inter | 14px | 1.5 | 0 | Default body |
| `text-body-sm` | Inter | 12px | 1.45 | 0 | Meta, captions |
| `text-mono-data` | JetBrains Mono | 13px | 1.4 | 0 (`tabular-nums`) | Stat rows, odds, percentages |

`tabular-nums` on `text-mono-data` is mandatory — fixes column jitter on the Tale of the Tape and parlay rows.

Audit replaces all ad-hoc `text-[10px]`, `text-[13px]`, `text-[20px]` calls in components with these tokens.

## 4. Spacing scale

```
0   4   8   12   16   24   32   48   64   96
```

Notable: no 6, 10, 14, 20, 28, 40. Restraint is the point — fewer choices means more uniformity.

Tailwind's defaults remain available (`p-2`, `gap-4`, etc.) — these tokens go through `theme.extend.spacing`, so off-scale values like `p-[14px]` flag in code review.

### Vertical rhythm conventions

| Pattern | Value |
|---|---|
| Section divider (label + rule + meta) | `mt-8 mb-4` (32px above, 16px below) |
| Card stack inside a section | `gap-3` (12px) |
| Page H1 bottom margin | `mb-6` (24px) |
| Page top padding (below navbar) | `pt-8` (32px) on desktop, `pt-6` (24px) on mobile |
| Group of related cards (fights on a card) | `gap-2` (8px) |

## 5. Edge-state primitives

Three new components in `src/components/ui/`.

### `<Skeleton kind="row | card | tile" count={n} />`
- Subtle gradient (`#1f1f1f → #333 → #1f1f1f`) shimmering left-to-right at 1.4s linear infinite.
- Hard rectangular edges. No rounding.
- `kind="row"` → 14px tall × 100% wide bar.
- `kind="card"` → matches the `EventRow` / `FightRow` shape (border + inner padding).
- `kind="tile"` → matches the fighter-tile aspect ratio.
- `count` defaults to 3.

### `<EmptyState label title body cta? />`
- Brutalist treatment: `text-label-md` red label up top (e.g. "NO PREDICTIONS YET"), `text-display-md` title, `text-body-sm` gray body.
- Optional `cta` slot renders a snappy-recipe button.
- Centered in its container with `min-height: 240px`.
- Used by every list page when the underlying query returns zero rows.

### `<ErrorState title body retry? />`
- Red bordered (`border-2 border-ufc-red`) block.
- `text-label-md` red label "FIGHT STOPPED" (UFC ref-stoppage tone).
- `text-display-sm` title, `text-body-sm` body for the error detail.
- Optional `retry` callback wires a snappy button labelled "RUN IT BACK".
- Used in every page-level data-fetch try/catch.

## 6. Audit pass

Three sweeps, in this order. Each sweep is a single pass over the codebase.

### Sweep 1 — Components (14 files in `src/components/`)
- Migrate every off-scale spacing class to the spacing scale.
- Migrate every ad-hoc `text-[Npx]` to a type token.
- Migrate every transition to motion tokens.
- Add hover, focus, and (where applicable) press states to every clickable surface: `FightRow`, `EventRow`, `Navbar`, fighter tiles, parlay option toggles, recommended-bet cards.
- **No structural refactors.** Pure className and inline-style changes.
- **Escape hatch:** if a component genuinely cannot be brought to tokens without restructuring (e.g. inline styles deeply coupled to layout, hardcoded magic numbers in JS), add a `// TODO(polish): needs structural refactor — <one-line reason>` comment and move on. Polish pass does not expand to refactor work; the violation is tracked for a follow-up.

### Sweep 2 — Pages (7 files in `src/app/`)
- Replace ad-hoc loading divs with `<Skeleton>`.
- Replace "No data" / empty strings with `<EmptyState>`.
- Wrap top-level `fetch` blocks with try/catch and render `<ErrorState>` on failure (with retry that re-runs the fetch).
- No deeper structural changes.

### Sweep 3 — Cross-cutting verification
- Tab through every page from the top once. Every focusable element must show the teal ring; no layout shift on focus.
- Resize the dev browser to 375 / 768 / 1280 widths on each page; spacing scale must survive without horizontal scroll or collapse.
- DevTools Network → Slow 3G; reload each list page; verify Skeleton renders and reads as designed (not as a layout placeholder).
- Kill `/api/events` (rename the route file briefly); reload the home page; verify ErrorState renders.

## Verification & rollout

- The dev server stays running for the entire pass.
- After each sweep, manually walk every page and exercise hover, focus, press.
- No automated tests added. UI polish is not testable as unit/integration tests.
- The work lands as a single PR on the existing `ui/brutalist-redesign` branch (this is incremental polish on already-merged-style work, not a new feature).

## Open decisions

None. All decisions resolved during brainstorm:
- Token surface — Tailwind + CSS vars (Section 1).
- Motion personality — snappy / mechanical (Section 2).
- Type and spacing values — locked (Sections 3, 4).
- Edge-state primitives — three new components in `src/components/ui/` (Section 5).
- Audit scope — 14 components + 7 pages, three-sweep order (Section 6).
- Out of scope — new brutalist accents, color rule changes (Scope).

## Non-goals

- Not adding new pages.
- Not touching the API, scrapers, or database.
- Not adding tests.
- Not changing component APIs (props stay as-is across all 14 existing components).
- Not introducing animation libraries (framer-motion, etc.) — plain CSS / Tailwind only.
