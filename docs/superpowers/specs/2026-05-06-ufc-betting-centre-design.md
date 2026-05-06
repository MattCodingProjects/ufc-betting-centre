# UFC Betting Centre — Design Spec

## Overview

A desktop-first web application for UFC fight analysis and betting recommendations. Combines web-scraped fighter data, AI-generated predictions (via Claude API), critic picks from established MMA analysts, and social media discourse from X and Reddit into a single hub. UFC-themed dark aesthetic (black/red/gold).

Personal use initially, architected cleanly so multi-user support can be added later without a rewrite.

## Tech Stack

- **Frontend:** Next.js (React) with Tailwind CSS
- **Backend:** Next.js API routes
- **Scraping:** Python scripts (BeautifulSoup/requests) invoked from the app
- **AI Analysis:** Claude API for predictions, breakdowns, and bet recommendations
- **Database:** SQLite via better-sqlite3
- **Social Data:** X and Reddit scraping/API

## Page Flow

Three-level drill-down navigation:

```
Events List → Fight Card → Fight Detail
```

Plus secondary pages accessible from within the flow.

### Page 1: Events List (Landing Page)

- Lists all upcoming UFC events
- Next event is visually highlighted (red border, prominent)
- Each event card shows:
  - Event name (e.g. "UFC 315")
  - Date and venue
  - Main event headline (e.g. "Islam vs. Holloway")
  - Countdown timer to event
  - Number of fights on the card
- Click an event to drill into its fight card
- "Refresh" button at the top to trigger a data scrape/update

### Page 2: Fight Card

- Back navigation to Events List
- Event header: name, date, venue
- Fights split into sections: **Main Card** and **Prelims**
- Each fight row shows:
  - Both fighter names
  - AI-generated win probability for each fighter (e.g. 68% vs 32%)
  - Weight class
  - Click arrow to drill into fight detail
- Main card fights are visually more prominent than prelims

### Page 3: Fight Detail

- Back navigation to Fight Card
- Fighter head-to-head display at top:
  - Photos (scraped), names, records, win probabilities
- Sections (each in its own card with colored left border):

#### AI Prediction
  - Win probability with confidence level
  - Full written analysis covering:
    - Striking comparison
    - Grappling/wrestling comparison
    - Cardio and pace
    - Recent form and momentum
    - Stylistic matchup advantages
    - Key factors that could swing the fight

#### Recommended Bet
  - Primary bet recommendation (e.g. "Moneyline: Islam Makhachev")
  - Secondary bet options:
    - Method of victory (KO/TKO, submission, decision)
    - Over/under rounds
    - Parlay suggestions with other fights
  - Each recommendation includes reasoning (e.g. "Both fighters have gone to decision in 4 of last 5 — take Over 2.5 rounds")
  - Confidence indicator for each bet type

#### Critic Picks
  - Summary line (e.g. "5-1 Islam")
  - Individual critic picks with their reasoning/quotes where available
  - Critics listed: Ariel Helwani, Brett Okamoto, Luke Thomas, Dan Hardy, Chael Sonnen, MMAJunkie staff, Robin Black, Jack Slack, Michael Bisping, Daniel Cormier, Teddy Atlas

#### Tale of the Tape
  - Side-by-side stat comparison: height, reach, age, weight class, stance
  - Striking stats: significant strikes per minute, striking accuracy, strikes absorbed
  - Grappling stats: takedown average, takedown accuracy, takedown defense, submission average

#### Social Feed
  - Recent relevant posts from X (tweets from tracked analysts + search results)
  - Reddit threads from r/MMA and r/MMAbetting
  - Each post shows: author, content/snippet, timestamp, link to original

### Page 4: Fighter Profile (Secondary)

- Accessible by clicking a fighter's name from any fight detail page
- Fighter photo, name, nickname
- Record (W-L-D), weight class, stance, team/gym
- Physical stats: height, reach, leg reach, age
- Performance stats: sig strikes landed/min, striking accuracy, takedown avg, submission avg
- Recent fight history with results
- Win/loss streak indicator
- Fighting style summary (AI-generated)

### Page 5: Critics Hub (Secondary)

- Accessible from navigation
- Overview matrix: all fights for the selected event as rows, all critics as columns
- Each cell shows the critic's pick
- Consensus indicator per fight
- Click a critic name to see their full prediction history/accuracy

## Navigation

- Top navigation bar with UFC Betting Centre branding
- Links: Events (home), Critics Hub
- Fighter Profile is reached by clicking fighter names (not in nav)
- Breadcrumb-style back navigation on drill-down pages

## Data Architecture

### SQLite Schema

**events**
- id, name, date, venue, location, card_status, created_at, updated_at

**fights**
- id, event_id (FK), fighter_a_id (FK), fighter_b_id (FK), weight_class, card_position (main/prelim), bout_order, created_at, updated_at

**fighters**
- id, name, nickname, record_wins, record_losses, record_draws, height, reach, stance, weight_class, dob, team, sig_strikes_per_min, striking_accuracy, strikes_absorbed_per_min, takedown_avg, takedown_accuracy, takedown_defense, submission_avg, photo_url, created_at, updated_at

**predictions**
- id, fight_id (FK), source_type (ai/critic), source_name, picked_fighter_id (FK), confidence, method_of_victory, reasoning, created_at

**recommended_bets**
- id, fight_id (FK), bet_type (moneyline/method/rounds/parlay), pick, reasoning, confidence, created_at

**social_posts**
- id, fight_id (FK), platform (x/reddit), author, content, url, posted_at, fetched_at

### Scraping Targets

| Source | Data | Method |
|--------|------|--------|
| UFC.com | Event schedule, fight cards | BeautifulSoup |
| Sherdog / Tapology | Fighter records, stats, tale of the tape | BeautifulSoup |
| X (Twitter) | Critic posts, fight discussion | Scraping / search |
| Reddit | r/MMA, r/MMAbetting prediction threads | Reddit API (PRAW) or scraping |

### Data Refresh Flow (On-Demand)

User clicks "Refresh" button:

1. Python scrapers pull latest events and fight cards from UFC.com
2. Fighter stats scraped/updated from Sherdog/Tapology
3. Social posts fetched for each fight matchup (X + Reddit)
4. Claude API called for each fight to generate:
   - Win probability and confidence
   - Full fight analysis
   - Recommended bets with reasoning
5. All data persisted to SQLite
6. Frontend refreshes to show updated data

## Visual Design

- **Theme:** UFC fight-night aesthetic
- **Background:** Dark (#111, #1a1a1a)
- **Primary accent:** Red (#e63946) — used for branding, VS indicators, danger/underdog
- **Secondary accent:** Gold (#b8860b) — used for labels, section headers, highlights
- **Positive/favorite:** Teal (#4ecdc4) — used for favored fighter probability
- **Typography:** Bold, uppercase headings with letter-spacing for section labels
- **Cards:** Dark cards (#1a1a1a) with subtle borders (#333), colored left borders for sections on detail page
- **Layout:** Desktop-first, max-width container, clean spacing

## Project Structure

```
ufc-betting-centre/
├── src/
│   ├── app/                    # Next.js App Router
│   │   ├── page.tsx            # Events List (landing)
│   │   ├── events/
│   │   │   └── [eventId]/
│   │   │       ├── page.tsx    # Fight Card
│   │   │       └── fights/
│   │   │           └── [fightId]/
│   │   │               └── page.tsx  # Fight Detail
│   │   ├── fighters/
│   │   │   └── [fighterId]/
│   │   │       └── page.tsx    # Fighter Profile
│   │   ├── critics/
│   │   │   └── page.tsx        # Critics Hub
│   │   ├── api/
│   │   │   ├── refresh/        # Trigger scrape + AI analysis
│   │   │   ├── events/         # CRUD events
│   │   │   ├── fights/         # CRUD fights
│   │   │   ├── fighters/       # CRUD fighters
│   │   │   └── predictions/    # CRUD predictions
│   │   ├── layout.tsx          # Root layout with nav
│   │   └── globals.css         # Tailwind + UFC theme
│   ├── lib/
│   │   ├── db.ts               # SQLite connection + queries
│   │   └── types.ts            # TypeScript interfaces
│   └── components/
│       ├── Navbar.tsx
│       ├── EventCard.tsx
│       ├── FightRow.tsx
│       ├── FighterHead2Head.tsx
│       ├── AIPrediction.tsx
│       ├── RecommendedBet.tsx
│       ├── CriticPicks.tsx
│       ├── TaleOfTheTape.tsx
│       ├── SocialFeed.tsx
│       └── CountdownTimer.tsx
├── scraper/                    # Python scraping scripts
│   ├── requirements.txt
│   ├── scrape_events.py
│   ├── scrape_fighters.py
│   ├── scrape_social.py
│   └── analyze.py              # Claude API calls for predictions
├── database/
│   ├── schema.sql
│   └── ufc.db                  # SQLite database file
├── tailwind.config.ts
├── package.json
└── next.config.ts
```

## Error Handling

- Scraping failures: log which source failed, continue with available data, show "last updated" timestamp per data source
- Claude API failures: show cached predictions if available, display "AI analysis unavailable" otherwise
- Missing fighter data: graceful fallback with "Stats not available" rather than broken UI
- Rate limiting: respect robots.txt and add delays between scrape requests

## Future Considerations (Not In Scope Now)

- User authentication and accounts
- Mobile responsive design
- Historical bet tracking and P&L
- Betting odds integration from sportsbooks
- Push notifications for fight card changes
- Fighter comparison tool
- Scheduled auto-refresh (currently on-demand only)
