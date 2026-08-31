# Terminus

Agentic student planner: upload a course handout (PDF / DOCX / TXT / MD) and Terminus extracts
deadlines and exams, builds a per-deliverable checklist, lays out study blocks on a calendar, and
exports to `.ics`. An optional tool-calling agent (Agnes AI) can answer questions about your plan and
mutate it for you.

This repo is being re-platformed from the original local **Streamlit** app to **Next.js (App Router)
+ serverless Postgres**, deployable on Vercel. See
[`docs/plans/2026-08-31-nextjs-replatform.md`](docs/plans/2026-08-31-nextjs-replatform.md).

## Architecture (target)

- **Frontend:** Next.js 15 App Router + React 19 + Tailwind.
- **API:** Route Handlers under `src/app/api/*` (extract, reschedule, agent, ics, events).
- **LLM:** Agnes AI (`agnes-2.5-flash`), OpenAI-compatible gateway at `https://apihub.agnes-ai.com/v1`.
- **Data:** Neon serverless Postgres via Drizzle ORM (replaces the old local SQLite `terminus.db`).
- **Hosting:** Vercel (auto-deploys `main`; per-PR Preview builds).

## Local dev

```bash
npm install
cp .env.example .env          # fill AGNES_API_KEY (optional; regex fallback works without it) + DATABASE_URL
npm run db:push               # create events/tasks tables on Neon
npm run dev                   # http://localhost:3000
```

## Deploy (Vercel)

1. Import the repo in the Vercel dashboard (or `vercel link`).
2. Set env vars `AGNES_API_KEY`, `AGNES_MODEL`, `DATABASE_URL`, `APP_URL` for both Production and
   Preview.
3. Provision Neon and run `npm run db:push`.
4. Push branch → open PR → Preview deploys automatically. Merge to `main` → Production.

## Original (Streamlit) version

The legacy local app (`app.py`, `ai.py`, `parser_utils.py`, `scheduler.py`, `storage.py`) is preserved
on `main` and documented in the plan above. It runs with `pip install -r requirements.txt && streamlit run app.py`.
