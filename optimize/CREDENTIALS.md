# Credentials & external setup

Everything the app needs from third parties, **where to get it**, and **what happens if you don't have it** (the app is built to degrade gracefully — nothing crashes when a credential is missing).

> TL;DR for the new analytics feature (F1): it needs the LinkedIn **`r_member_social`** read scope, which requires a LinkedIn product approval. Until that's granted, the app still runs — it just shows **"Analytics unavailable"** instead of like/comment counts. You do **not** need to block on this.

---

## 1. LinkedIn analytics — `r_member_social` (NEW, for F1/F2)

**What it unlocks:** reading **like and comment counts** for the user's own published posts. (Impressions/CTR are *not* available for personal profiles at all — that's a LinkedIn platform limit, not a setup step.)

**Where to get it:**
1. Go to the **LinkedIn Developer Portal** → https://www.linkedin.com/developers/apps → your app.
2. Open the **Products** tab.
3. The scope `r_member_social` is included with the **"Share on LinkedIn"** / **"Sign In with LinkedIn using OpenID Connect"** product family. Request/verify the product that grants **`r_member_social`** is **approved** (status "Added"). Some accounts get it instantly; others require LinkedIn review.
4. Confirm under the **Auth** tab → **OAuth 2.0 scopes** that `r_member_social` is listed.
5. **The user must re-connect LinkedIn in the app** (Settings → reconnect) so the new scope is consented and the stored token is reissued with read access. Tokens issued before this change do **not** have the scope.

**Env vars (already used by the app, unchanged):**
- `LINKEDIN_CLIENT_ID`
- `LINKEDIN_CLIENT_SECRET`
- `LINKEDIN_REDIRECT_URI`

The app's OAuth request now asks for `openid profile w_member_social r_member_social` (`auth.controller.js`).

**If you DON'T have it (graceful behaviour — implemented):**
- `POST /api/agent/analytics/sync` still returns `200` with `{ available:false, reason:"no_scope" }`.
- The History page shows **"LinkedIn analytics access not granted…"** under each published post instead of counts, and the **Sync analytics** button shows a warning toast explaining why — it never errors.
- Best-time-to-post (F2) automatically falls back to the **static heuristic** (Tue–Thu ~9 AM) until real engagement data exists.
- Background 6-hourly sync logs a warning and moves on; no crash.

**Reason codes the UI maps** (`metrics.reason`): `no_scope` (401/403 — scope/product missing), `unsupported` (400/404 — post not readable), `error` (transient/network), `ok`.

---

### Where the counts show up in the app (once granted)
- **History page** → expand any **Published** post → an engagement row shows **👍 likes** and **💬 comments**. Before approval it shows *"LinkedIn analytics access not granted…"* instead.
- The **"Sync analytics"** button (top of History) pulls fresh counts on demand; a background job also refreshes every 6h.
- **Best time to post** (schedule panel hint) sharpens from the static heuristic to your real data once enough engaged posts exist.

### IS THERE AN ENV VAR FOR THIS? — No.
`r_member_social` is **not** an API key — it's an OAuth **scope**, so there is nothing to paste into `.env`. You already have `LINKEDIN_CLIENT_ID` / `LINKEDIN_CLIENT_SECRET` / `LINKEDIN_REDIRECT_URI`; those stay exactly as they are. To "enable" analytics you do **two** things, both outside `.env`:
1. **LinkedIn Developer Portal** → your app → **Products** → get the product that grants `r_member_social` **approved**.
2. **In the app** → Settings → **reconnect LinkedIn** (so the token is re-issued with the new scope).
That's it. No code/env change needed — the scope is already in the OAuth request.

## 2. LinkedIn publishing — `w_member_social` (EXISTING)

Already set up and working (text, image, and carousel/document posts). Part of the "Share on LinkedIn" product. No action needed.

---

## 3. Other services already wired (for reference)

| Service | Env var(s) | Used for | If missing |
|---|---|---|---|
| Anthropic (Claude) | `ANTHROPIC_API_KEY` | "Claude" provider generation | "Free (Groq)" provider still works |
| Groq | `GROQ_API_KEY` | "Free" provider generation | Claude provider still works |
| Tavily | `TAVILY_API_KEY` | research step | generation degrades (less grounded) |
| Hugging Face | `HF_TOKEN` | image diffusion fallback | SVG image path still used |
| Google Drive | `GOOGLE_DRIVE_*` | hosting images / slides | image features disabled, text posts fine |
| MongoDB | `MONGODB_URI` | all storage | app can't start (required) |
| Cron | `CRON_SECRET` | external cron trigger | manual/scheduler still work |
| Redis (F6 jobs) | `REDIS_URL` | durable background job queue | **in-process queue used** (works; jobs lost on restart) |

### Redis (F6 background jobs) — OPTIONAL
`bullmq` + `ioredis` are already installed. Leave `REDIS_URL` commented in `.env` → the in-process queue runs (fine for one server). Uncomment it with a real URL → durable BullMQ queue (retries, survives restarts, scales).
**Where to get a free Redis URL:** Upstash (https://console.upstash.com — `rediss://` URL), Redis Cloud (https://redis.io/try-free), or local `docker run -p 6379:6379 redis` → `redis://localhost:6379`. Optional `JOB_CONCURRENCY` (default 3). Full detail: `F6_BACKGROUND_JOBS.md`.

---

## What you need to do RIGHT NOW vs LATER

- **Right now:** nothing. The app runs; analytics shows "unavailable" gracefully.
- **Later (when you have time):** request/confirm `r_member_social` on the LinkedIn app, then reconnect LinkedIn in-app. Counts + data-driven best-times start populating on the next sync automatically.
