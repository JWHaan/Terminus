# Terminus → Next.js / Vercel Re-platform Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Re-platform the local Streamlit Terminus handout-planner into a deployable Next.js (App Router) web app on Vercel, preserving every current capability (handout upload → AI extraction → checklist + calendar + .ics, rescheduler, tool-calling agent) and replacing the local-only SQLite/Streamlit stack with serverless Postgres + React.

**Architecture:** Next.js App Router frontend + serverless Route Handlers for the API. The Agnes AI integration (OpenAI-compatible, `https://apihub.agnes-ai.com/v1`) is kept as-is but bumped `agnes-2.0-flash` → `agnes-2.5-flash`; the deterministic scheduler is ported line-for-line to TypeScript (Vercel has no durable Python runtime for app code). Persistence moves from local `terminus.db` SQLite to serverless Postgres (Neon/Vercel Postgres) accessed via Drizzle ORM. Uploaded file bytes stay in-memory for text extraction; extracted text + structured rows live in Postgres.

**Tech Stack:** Next.js 15 (App Router, TS strict), React 19, Tailwind CSS v3, Drizzle ORM + Neon serverless Postgres (`@neondatabase/serverless`), `openai` SDK (Agnes gateway), `pdfjs-dist` + `mammoth` (PDF/DOCX text), `ical-generator` (`.ics`), `zod` (schema validation), Vitest (unit). Vercel for hosting.

**Spec:** `README.md` (current feature list) + the 2026-08-31 research brief in this repo's chat. This plan argues from those; executors read both.

## Global Constraints

- Keep the current feature set intact: PDF/DOCX/TXT/MD upload; extract assignments/exams/quizzes/projects/presentations/labs/deadlines; per-deliverable checklist; calendar with study blocks; change available hours + reshuffle; mark todo/doing/done; export `.ics`; Agnes AI extraction AND regex fallback when no `AGNES_API_KEY`.
- Agnes is OpenAI-compatible: `new OpenAI({ api_key: process.env.AGNES_API_KEY, baseURL: "https://apihub.agnes-ai.com/v1" })`, model `agnes-2.5-flash`. `response_format` json_schema with `strict: true`.
- Do NOT run a Streamlit server or keep any SQLite file. Vercel has ephemeral disk + no durable Python app runtime.
- Data model MUST mirror `storage.py`: events(course_code, course_name, title, kind, due_date, due_time, weight, description, source_quote, source_file) and tasks(task_id→event_id, task_title, details, estimated_hours, priority, status).
- Scheduler rules (from `scheduler.py`): only incomplete tasks; earlier due date first; higher priority first; split tasks into ≤3h blocks; never exceed a day's available hours; emit a warning when a task cannot be fully scheduled before its due date.
- Conventional Commits; each task = one PR-able commit (squash-merged to `main`).
- TS strict mode on; no `any` in new code without a documented cast.

---

## File Structure

```
package.json                      # deps + scripts
tsconfig.json                    # strict
next.config.mjs                  # no special needs; future image/blob config
postcss.config.mjs               # tailwind
tailwind.config.ts
.env.example                     # AGNES_API_KEY, DATABASE_URL, APP_URL
drizzle.config.ts                # drizzle-kit -> Neon
src/
  app/
    layout.tsx                   # root shell, fonts, metadata
    globals.css                  # tailwind + theme tokens
    page.tsx                     # planner UI (upload + tabs: Calendar/Checklist/Agent/Data)
    api/
      extract/route.ts           # POST handout -> ExtractedHandout (Agnes or fallback)
      reschedule/route.ts        # POST tasks+availability -> blocks+warnings
      agent/route.ts             # POST chat turn -> agent reply + mutations
      ics/route.ts               # GET/POST events+blocks -> .ics
  lib/
    db.ts                        # drizzle client (Neon)
    schema.ts                    # events/tasks tables + types
    agnes.ts                     # OpenAI client, schemas, AGENT_TOOLS port
    parser.ts                    # PDF/DOCX/TXT/MD -> text (TS port of parser_utils)
    fallback.ts                  # regex deadline parser (TS port)
    scheduler.ts                 # reschedule_tasks (TS port, tested)
    ics.ts                       # build .ics (TS port of build_calendar_ics)
    types.ts                     # shared DTOs
tests/
  parser.test.ts
  fallback.test.ts
  scheduler.test.ts
  ics.test.ts
```

---

## Phase 0 — Foundation & deployable MVP

### Task 1: Scaffold Next.js project

**Files:**
- Create: `package.json`, `tsconfig.json`, `next.config.mjs`, `postcss.config.mjs`, `tailwind.config.ts`, `src/app/layout.tsx`, `src/app/globals.css`, `src/app/page.tsx`
- Test: (none — scaffold; verify boot)

- [ ] **Step 1: Write `package.json`**
```json
{
  "name": "terminus",
  "private": true,
  "scripts": {
    "dev": "next dev",
    "build": "next build",
    "start": "next start",
    "lint": "next lint",
    "test": "vitest run",
    "typecheck": "tsc --noEmit",
    "db:push": "drizzle-kit push"
  },
  "dependencies": {
    "next": "^15.1.0",
    "react": "^19.0.0",
    "react-dom": "^19.0.0",
    "openai": "^4.77.0",
    "drizzle-orm": "^0.38.0",
    "@neondatabase/serverless": "^0.10.4",
    "pdfjs-dist": "^4.8.0",
    "mammoth": "^1.8.0",
    "ical-generator": "^8.0.0",
    "zod": "^3.24.0"
  },
  "devDependencies": {
    "typescript": "^5.7.0",
    "@types/node": "^22.10.0",
    "@types/react": "^19.0.0",
    "@types/react-dom": "^19.0.0",
    "tailwindcss": "^3.4.0",
    "postcss": "^8.4.0",
    "autoprefixer": "^10.4.0",
    "drizzle-kit": "^0.30.0",
    "vitest": "^2.1.0"
  }
}
```

- [ ] **Step 2: Write `tsconfig.json`** (strict, Next defaults)
```json
{
  "compilerOptions": {
    "target": "ES2022",
    "lib": ["dom", "dom.iterable", "ES2022"],
    "allowJs": false,
    "skipLibCheck": true,
    "strict": true,
    "noEmit": true,
    "esModuleInterop": true,
    "module": "esnext",
    "moduleResolution": "bundler",
    "resolveJsonModule": true,
    "isolatedModules": true,
    "jsx": "preserve",
    "incremental": true,
    "plugins": [{ "name": "next" }],
    "paths": { "@/*": ["./src/*"] }
  },
  "include": ["next-env.d.ts", "**/*.ts", "**/*.tsx", ".next/types/**/*.ts"],
  "exclude": ["node_modules"]
}
```

- [ ] **Step 3: Write `next.config.mjs`, `postcss.config.mjs`, `tailwind.config.ts`**
```js
// next.config.mjs
/** @type {import('next').NextConfig} */
export default {};
```
```js
// postcss.config.mjs
export default { plugins: { tailwindcss: {}, autoprefixer: {} } };
```
```ts
// tailwind.config.ts
import type { Config } from "tailwindcss";
export default {
  content: ["./src/**/*.{ts,tsx}"],
  theme: { extend: {} },
  plugins: [],
} satisfies Config;
```

- [ ] **Step 4: Write `src/app/globals.css` + `src/app/layout.tsx` + a minimal `src/app/page.tsx`**
```css
/* globals.css */
@tailwind base;
@tailwind components;
@tailwind utilities;
```
```tsx
// layout.tsx
export const metadata = { title: "Terminus — Student Planner", description: "Turn course handouts into a study plan." };
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-neutral-50 text-neutral-900 antialiased">{children}</body>
    </html>
  );
}
```
```tsx
// page.tsx (placeholder until Task 6)
export default function Page() {
  return <main className="p-8"><h1 className="text-2xl font-bold">Terminus</h1><p>Scaffold online.</p></main>;
}
```

- [ ] **Step 5: Install and verify boot**
Run: `npm install && npm run build`
Expected: build succeeds, no type errors.

- [ ] **Step 6: Commit**
```bash
git add -A && git commit -m "chore: scaffold Next.js App Router project"
```

### Task 2: Serverless Postgres + Drizzle schema (mirror storage.py)

**Files:**
- Create: `src/lib/db.ts`, `src/lib/schema.ts`, `drizzle.config.ts`, `.env.example`
- Test: `tests/` none; verify `db:push` connects (needs `DATABASE_URL`).

- [ ] **Step 1: Write `src/lib/schema.ts`** mirroring `storage.py` tables
```ts
import { pgTable, serial, text, real, timestamp } from "drizzle-orm/pg-core";

export const events = pgTable("events", {
  eventId: serial("event_id").primaryKey(),
  courseCode: text("course_code"),
  courseName: text("course_name"),
  title: text("title").notNull(),
  kind: text("kind").notNull(),
  dueDate: text("due_date").notNull(),
  dueTime: text("due_time"),
  weight: text("weight"),
  description: text("description"),
  sourceQuote: text("source_quote"),
  sourceFile: text("source_file"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const tasks = pgTable("tasks", {
  taskId: serial("task_id").primaryKey(),
  eventId: serial("event_id").references(() => events.eventId, { onDelete: "cascade" }).notNull(),
  taskTitle: text("task_title").notNull(),
  details: text("details"),
  estimatedHours: real("estimated_hours").notNull().default(1),
  priority: text("priority").notNull().default("medium"),
  status: text("status").notNull().default("todo"),
  createdAt: timestamp("created_at").defaultNow(),
});
```

- [ ] **Step 2: Write `src/lib/db.ts`**
```ts
import { drizzle } from "drizzle-orm/neon-http";
import { neon } from "@neondatabase/serverless";
import * as schema from "./schema";

const sql = neon(process.env.DATABASE_URL!);
export const db = drizzle(sql, { schema });
```

- [ ] **Step 3: Write `drizzle.config.ts` + `.env.example`**
```ts
// drizzle.config.ts
export default {
  schema: "./src/lib/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: { url: process.env.DATABASE_URL! },
};
```
```bash
# .env.example
AGNES_API_KEY=
DATABASE_URL=postgresql://user:pass@host/dbname?sslmode=require
APP_URL=http://localhost:3000
```

- [ ] **Step 4: Verify migration target exists (provision Neon, then)**
Run: `npm run db:push`
Expected: tables `events`, `tasks` created.

- [ ] **Step 5: Commit**
```bash
git add -A && git commit -m "feat: add Drizzle schema mirroring storage.py + Neon client"
```

### Task 3: File text extraction (TS port of parser_utils.py)

**Files:**
- Create: `src/lib/parser.ts`, `tests/parser.test.ts`
- Consumes: uploaded `File`/`Blob` bytes from the API route.
- Produces: `extractText(file: { name: string; bytes: Uint8Array }): Promise<string>`.

- [ ] **Step 1: Write failing test**
```ts
// tests/parser.test.ts
import { extractText } from "@/lib/parser";
const enc = new TextEncoder();
test("reads plain txt", async () => {
  const out = await extractText({ name: "a.txt", bytes: enc.encode("Due 12 Mar 2026") });
  expect(out).toContain("Due 12 Mar 2026");
});
```
- [ ] **Step 2: Run, expect FAIL** (`extractText` undefined)
Run: `npm test -- parser`
- [ ] **Step 3: Implement `src/lib/parser.ts`**
```ts
import * as pdfjs from "pdfjs-dist";
import mammoth from "mammoth";

export async function extractText(file: { name: string; bytes: Uint8Array }): Promise<string> {
  const name = file.name.toLowerCase();
  const buf = Buffer.from(file.bytes);
  if (name.endsWith(".pdf")) {
    const doc = await pdfjs.getDocument({ data: new Uint8Array(file.bytes) }).promise;
    const pages: string[] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const tc = await page.getTextContent();
      pages.push(tc.items.map((it: any) => "str" in it ? it.str : "").join(" "));
    }
    return pages.map((p, i) => `\n--- Page ${i + 1} ---\n${p}`).join("\n").trim();
  }
  if (name.endsWith(".docx")) {
    const { value } = await mammoth.extractRawText({ buffer: buf });
    return value.trim();
  }
  if (name.endsWith(".txt") || name.endsWith(".md")) {
    return buf.toString("utf-8").trim();
  }
  throw new Error("Unsupported file type. Upload PDF, DOCX, TXT, or MD.");
}
```
- [ ] **Step 4: Run, expect PASS** `npm test -- parser`
- [ ] **Step 5: Commit**

### Task 4: Regex fallback parser (TS port of simple_deadline_fallback)

**Files:** Create `src/lib/fallback.ts`, `tests/fallback.test.ts`
- Produces: `simpleDeadlineFallback(text: string, filename: string): CourseEvent[]`.

- [ ] **Step 1: Write failing test** asserting a known line yields one event with correct `kind`/`dueDate`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Port `simple_deadline_fallback` + `default_checklist` from `parser_utils.py` to TS (identical keyword/date regexes, dayfirst parsing via `date-fns`/`luxon`).**
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit**

### Task 5: Agnes extraction endpoint (bump to 2.5-flash) + schemas

**Files:** Create `src/lib/agnes.ts`, `src/app/api/extract/route.ts`
- Consumes: extracted handout text + filename + student_context.
- Produces: `ExtractedHandout` (zod-validated). Falls back to `simpleDeadlineFallback` when no key.

- [ ] **Step 1: Write `src/lib/agnes.ts`** with OpenAI client pointing at `https://apihub.agnes-ai.com/v1`, model `agnes-2.5-flash`, zod schemas mirroring the Pydantic models (`ChecklistItem`, `CourseEvent`, `ExtractedHandout`, `TimelineAdvice`), and `AGENT_TOOLS` array ported from `ai.py`.
- [ ] **Step 2: Write `src/app/api/extract/route.ts`** — accepts multipart upload, calls `extractText` (Task 3), then `extractHandoutWithAgnes` if `AGNES_API_KEY` set else `simpleDeadlineFallback` (Task 4); returns `ExtractedHandout`.
- [ ] **Step 3: Manual verify** with `curl -F file=@sample.pdf localhost:3000/api/extract` (no key → fallback JSON).
- [ ] **Step 4: Commit**

### Task 6: Data layer + Planner UI (React replacement of app.py)

**Files:** Create `src/lib/data.ts`, expand `src/app/page.tsx`, add `src/app/api/events/route.ts` (insert + list).
- Port `insert_extracted_events` and `events_df`/`tasks_df` reads to Drizzle.

- [ ] **Step 1: `src/lib/data.ts`** — `insertExtracted(con, extracted, sourceFile)` and `listEvents()`, `listTasks()` using the Drizzle client.
- [ ] **Step 2: `api/events/route.ts`** — `POST` inserts an `ExtractedHandout`; `GET` lists events+tasks joined.
- [ ] **Step 3: Build `page.tsx`** with tabs: Upload (calls `/api/extract` then `/api/events`), Calendar (renders blocks + month view), Checklist (todo/doing/done + hours), Agent (chat, Task 10), Data (raw tables). Keep Tailwind, responsive.
- [ ] **Step 4: `npm run build` passes; manual smoke in browser.**
- [ ] **Step 5: Commit**

### Task 7: `.ics` export (TS port of build_calendar_ics)

**Files:** Create `src/lib/ics.ts`, `src/app/api/ics/route.ts`, `tests/ics.test.ts`
- [ ] **Step 1: Failing test** asserting valid VEVENT output for a sample event+block.
- [ ] **Step 2: Port using `ical-generator`.**
- [ ] **Step 3: Route returns `text/calendar` with `Content-Disposition: attachment`.**
- [ ] **Step 4: PASS + commit.**

### Task 8: Deploy to Vercel

**Files:** Create `vercel.json` (optional), `.github/workflows` not required (Vercel GitHub integration).
- [ ] **Step 1: `vercel link` / import repo in Vercel dashboard; set `AGNES_API_KEY`, `DATABASE_URL`, `APP_URL` env vars (also on Preview).**
- [ ] **Step 2: Provision Neon, run `db:push`.**
- [ ] **Step 3: Push branch, open PR; confirm Preview deploy builds & `/api/extract` works against Preview DB.**
- [ ] **Step 4: Commit a `README` deploy section; merge PR to `main` → Production.**

---

## Phase 1 — Agent & reschedule

### Task 9: Scheduler TS port (`/api/reschedule`)

**Files:** Create `src/lib/scheduler.ts`, `tests/scheduler.test.ts`
- Faithful port of `reschedule_tasks`, `build_default_availability`, `priority_weight`, `day_load`, `schedule_snapshot` from `scheduler.py`.

- [ ] **Step 1: Failing test** — given 2 tasks, limited availability, assert blocks ≤ capacity and earlier-due scheduled first.
- [ ] **Step 2: Port logic; assert warning emitted when short.**
- [ ] **Step 3: PASS + commit.**
- [ ] **Step 4: Wire `/api/reschedule` route; UI "Apply change and reshuffle".**

### Task 10: Agent chat endpoint (tool-calling port of agent_chat)

**Files:** Create `src/app/api/agent/route.ts` (uses `AGENT_TOOLS` from `agnes.ts`).
- Port tool implementations (`_get_upcoming_deadlines`, `_get_task_progress`, etc.) to TS operating on Drizzle rows; return `(reply, mutations)`.
- [ ] **Step 1: Implement endpoint returning reply + mutations; UI applies mutations (status/hours/availability/reschedule).**
- [ ] **Step 2: Manual chat test ("What is due this week?", "Mark task 1 done").**
- [ ] **Step 3: Commit.**

---

## Phase 2 — Make it a better student tool (post-MVP)

### Task 11: LMS ingestion (the missing Hackboard vision)
- Blackboard/eDimension connector: OAuth / SSO or credential scrape → pull assignments/exams → feed `/api/extract` path. This is the original hackathon angle not present in the current repo.

### Task 12: Calendar push (Google/Apple OAuth two-way sync) — replaces `.ics`-only.

### Task 13: Notifications — daily digest email / Telegram / Discord (Vercel Cron).

### Task 14: Proactive agent — nightly scan for at-risk deadlines, nudge.

## Phase 3 — Multi-device & polish
### Task 15: Auth (NextAuth) + per-user rows; PWA/offline; mobile polish.

---

## Self-Review

1. **Spec coverage:** upload(3,5,6) ✓; Agnes extract+fallback(4,5) ✓; checklist(6) ✓; calendar+blocks(6,9) ✓; reshuffle(9) ✓; todo/doing/done(6) ✓; `.ics`(7) ✓; agent(10) ✓; SQLite→Postgres(2) ✓; Vercel deploy(8) ✓; LMS/calendar-push/notifications(proactive)(11–14) ✓ as Phase 2.
2. **Placeholder scan:** `agnes.ts` AGENT_TOOLS port and Task 11–15 are scoped but not fully code-spec'd — acceptable as later-phase tasks; no "TBD" inside P0/P1 tasks.
3. **Type consistency:** `ExtractedHandout`/`CourseEvent` names shared by `agnes.ts`, `extract` route, `data.ts`. `reschedule_tasks` I/O in `scheduler.ts` matches UI usage. Drizzle column names (`eventId`, `courseCode`…) used consistently in `data.ts`.
