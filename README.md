# Blog Outline Agent

Paste a business website URL. An AI agent:

1. **Explores the site**, choosing for itself which pages to read (up to 6), and works out what the business sells and who it's for.
2. **Researches competitors**: it names likely competitors for the business's topics, then **visits their sites and blogs** to see what they actually publish.
3. **Plans 3 blog categories × 3 articles** tied to what the business sells.
4. **Writes a detailed outline** for each article (H2/H3 headings with specific points, FAQ, CTA, internal links).
5. **Reviews its own outlines** against a 6-point rubric and rewrites the weak ones.
6. Shows a **live, plain-English agent log** of every step and why it was taken, with token usage and estimated cost.

You then review the outlines:

- **✓ / ✕ on each card** marks it to keep or discard. **Save selection** stores the ticked outlines permanently (no login) and deletes the rejected ones. Unmarked outlines stay pending, and unsaved marks survive a reload.
- **Request changes** (disapprove with instructions) rewrites **only that one outline**, which then comes back for review.

- **Live app:** _add Vercel URL here_
- **Client note:** [NOTE.md](NOTE.md)

## Stack

Next.js 16 (App Router, TypeScript) · Tailwind CSS 4 · Google Gemini via `@google/genai` · Supabase Postgres · cheerio · zod · Vitest.
It's hosted on Vercel.

## Architecture

A full run makes about 25 AI calls, and on the Gemini free tier a single call can take over a minute. So **the browser orchestrates the run as a series of short API calls**. Each call does one bounded step, saves its result and log lines to the database, and returns. Reloading the page resumes from the last finished step, and two open tabs can't run the same step twice (a short DB lease handles that).

```mermaid
flowchart LR
  U[Browser<br/>page.tsx + useProjectRun] -->|POST /api/projects| C[Create / reuse project<br/>by domain]
  U -->|loop: one step per call| S{project.status}
  S -->|exploring| E[explore<br/>fetch 1 page + AI picks next]
  S -->|researching| R[research<br/>1 topic per call → synthesis]
  S -->|planning| P[plan<br/>3 × 3 titles]
  S -->|outlining| O[outline ×9<br/>3 in parallel]
  S -->|reviewing| V[review<br/>score all → rewrite weak, 1 per call]
  U -->|approve / disapprove| A[outlines/:id<br/>updates ONE row]
  E & R & P & O & V & A --> DB[(Supabase<br/>projects · outlines ·<br/>outline_versions · agent_logs)]
  E -->|safe fetch + SSRF guard| W[(Client website)]
  R -->|verify| X[(Competitor sites & blogs)]
  E & R & P & O & V & A --> G[[Gemini API]]
  U -->|GET /api/projects/:id every 3.5 s| DB
```

### Models (configurable through env)

On the free tier, full Flash models currently take about 70–85 s per call and Flash-Lite takes about 2–15 s, so the app uses two tiers:

| Tier | Used for | Default |
|---|---|---|
| quality | writing, reviewing and rewriting outlines | `gemini-3.8-flash` (`GEMINI_MODEL`) |
| fast | explore decisions, research, plan, instruction check | `gemini-3.5-flash-lite` (`GEMINI_FAST_MODEL`) |
| fallback | on a timeout, 429 or 503 | `gemini-3.5-flash-lite,gemini-3.1-flash-lite` (`GEMINI_FALLBACK_MODELS`) |

The log says when a fallback model wrote something.

**Research without Google Search:** grounding with Google Search isn't available on the Gemini free tier. By default, the research step asks the model for likely competitors, common questions and content gaps. The app then visits each competitor's homepage and blog and extracts their real article titles, which feed the synthesis step. The "sources" shown are pages the app actually visited. With a paid key, set `GEMINI_SEARCH_MODEL=gemini-3.8-flash` to use real grounded Google Search instead.

### API

| Route | What it does |
|---|---|
| `POST /api/projects` `{url}` | Normalize the URL, check the site is reachable, create the project (or reuse the one for that domain). Rate-limited per IP. |
| `GET /api/projects?url=` | Look up a project by website. Without `url`, return recent projects. |
| `GET /api/projects/:id` | Full state: profile, research, plan, outlines, log, cost. |
| `POST /api/projects/:id/explore` | One page read plus one AI decision. Call until `done`. |
| `POST /api/projects/:id/research` | One topic per call, then synthesis. |
| `POST /api/projects/:id/plan` | Choose 3 categories × 3 titles. |
| `POST /api/projects/:id/outline` `{articleIndex}` | Write one outline (idempotent). |
| `POST /api/projects/:id/review` | Score all outlines, then rewrite one weak outline per call. |
| `DELETE /api/projects/:id` | Delete a website: its outlines (saved ones too), version history and log. Rate-limited per IP. |
| `POST /api/projects/:id/regenerate` | Keep approved outlines and rewrite the rest. |
| `POST /api/projects/:id/selection` `{approve[], reject[]}` | Commit ✓/✕ marks: approve the ticked outlines and delete the rejected ones. Approved outlines are never deleted. |
| `POST /api/outlines/:id/approve` `{approved?}` | Approve one outline, or undo back to pending. |
| `POST /api/outlines/:id/disapprove` `{instructions}` | Request changes: rewrite only this outline. |

Every step checks what's already in the DB, so calling it twice doesn't duplicate work.

### Safety and reliability

- **SSRF guard** (`lib/fetchPage.ts`): http/https only, default ports, no credentials in URLs. **Every socket's DNS lookup is checked**, and private, loopback, link-local and metadata IPs are refused at connect time, which stops DNS-rebinding tricks. Requests stay on the same site, including across redirects (max 3), with a 10 s timeout and a 2 MB cap.
- **JS-heavy pages** (little text after parsing) are read with Gemini's URL context tool. If that fails, the log says so and the agent relies on the other pages and research.
- **AI output**: every call asks for JSON with a schema, validates it with zod, and retries once with the validation errors. 429/5xx errors and timeouts are retried with backoff and model fallback, and a friendly message is shown when the free quota runs out.
- **Rate limits** (DB-backed, per IP): 5 new websites, 30 rewrites and 10 deletions per hour (configurable). The saved list is shared and has no login, so deletion asks for confirmation and is rate-limited.
- **Database**: all access is server-side with the service role key. RLS is enabled with no policies, so the browser never gets DB access.

## Setup

```bash
npm install
cp .env.example .env      # fill in the keys
```

1. **Gemini key:** https://aistudio.google.com/apikey (the free tier works).
2. **Supabase:** create a project and copy the project URL and the **secret** (service role) key into `.env`. Create the tables either way:
   - **Automatically (recommended):** add the repository secrets listed under [Database migrations](#database-migrations). The GitHub Action applies everything in `supabase/migrations/`.
   - **By hand:** paste [`supabase/migrations/20261218090000_init.sql`](supabase/migrations/20261218090000_init.sql) into the Supabase **SQL Editor** and run it (it's safe to re-run).
3. `npm run dev`, then open http://localhost:3000.

```bash
npm test          # unit tests: URL normalization, SSRF guard, zod schemas, "revise updates one row", selection
npm run lint
npm run typecheck
```

## Database migrations

Schema changes live in `supabase/migrations/` as timestamped SQL files. [`.github/workflows/supabase-migrations.yml`](.github/workflows/supabase-migrations.yml) runs `supabase db push` on every push to `main` that touches that folder, and it can also be run from the Actions tab. Supabase records which migrations have run, so each file is applied once.

Repository secrets (**Settings → Secrets and variables → Actions**):

| Secret | Where to find it |
|---|---|
| `SUPABASE_ACCESS_TOKEN` | supabase.com → Account → **Access Tokens** → generate one |
| `SUPABASE_DB_PASSWORD` | the database password set when creating the project (**Project Settings → Database** to reset it) |
| `SUPABASE_PROJECT_ID` | the project ref: the `xxxx` in `https://xxxx.supabase.co` |

To change the schema, add a new file such as `supabase/migrations/20270105120000_add_column.sql` and push. Never edit a migration that has already run.

[`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs lint, typecheck and the unit tests on every push and pull request.

## Deploy (Vercel)

1. Push this repo to GitHub.
2. In Vercel: **Add New → Project →** import the repo (the framework is detected automatically).
3. Add the environment variables from `.env.example` (at least `GEMINI_API_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`).
4. Deploy. Agent routes use `maxDuration = 300` (Fluid compute, which is the default on new projects, allows this on the Hobby plan).

No login is needed: the deployed URL is public.

## Repo layout

```
app/page.tsx               UI (one page)
app/api/...                routes above
components/                UrlForm, AgentLog, BusinessCard, OutlineCard, useProjectRun (orchestrator)
lib/gemini.ts              client, JSON helper (zod + retry + fallback + usage)
lib/fetchPage.ts           safe fetcher + cheerio extraction + SSRF guard
lib/agent/                 explore, research, plan, outline, review, revise
lib/prompts/               one file per prompt
lib/db.ts                  Supabase queries
lib/pricing.ts             price table for cost estimates
supabase/migrations/       SQL migrations (applied by GitHub Actions)
.github/workflows/         Supabase migrations + CI
tests/                     Vitest
```

## Decisions and assumptions

These are defaults until the client confirms (see NOTE.md):

- Saved outlines are **shared**, grouped by website, with no login. Entering the same website again reopens its project.
- A second visit keeps approved outlines. **Regenerate unapproved** rewrites the rest.
- Old versions are stored in `outline_versions` but not shown in the UI yet.
- Outlines are written in the site's main language (English by default).
- Keyword ideas come from AI research; there's no search-volume data.
