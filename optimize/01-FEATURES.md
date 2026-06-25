# LinkedIn Automator — Feature Roadmap

> Candidate features we can build next, each with: **what** it is, **why** we need it, **what it affects**, **how** to implement it (files touched, external pieces), **complexity**, and a rough **time** estimate.

The estimates assume one developer already familiar with this codebase. "Complexity" is a 1–5 engineering-difficulty score (1 = trivial, 5 = hard/architectural).

Current capabilities (baseline — already built, do NOT re-list as features):
- Text post generation (Claude 3-pass pipeline / Groq 1-pass), Tavily research, hashtags
- Carousel generation (text + image slides), Drive-hosted slide images, PDF document publishing
- Cover image generation (SVG infographic + diffusion fallback)
- Autopilot (per-user scheduled auto-generation, approval or auto-publish)
- Scheduling + per-minute scheduler, manual posts (Prompt Studio), AI hooks/transform tools
- Shared Anthropic credit ledger, LinkedIn OAuth + publish (text/image/document)

---

## Tier 1 — High value, low/medium effort

### F1. Post analytics & engagement sync
**What:** Pull each published post's real LinkedIn metrics (impressions, likes, comments, reshares, CTR) and show them on the dashboard + per-post.

**Why:** Right now the app is "fire and forget" — we generate and publish but never learn what worked. Engagement data closes the loop: it lets the user (and later, the model) double down on topics/formats that perform. This is the single biggest product gap for a "content engine".

**What it affects:**
- `Post` model — add `metrics` sub-doc (`impressions`, `likes`, `comments`, `shares`, `clicks`, `lastSyncedAt`).
- New backend service `analytics.service.js` + a scheduler job.
- Dashboard (`linkf/src/components/dashboard/Charts.tsx`) + `PostTable`.

**How:**
1. LinkedIn's `rest/socialActions/{urn}` and the member-level analytics endpoints (requires `r_member_social` / organization scopes — **note:** member post analytics on LinkedIn are restricted; for personal profiles we may only get social-action counts, not impressions. Confirm scope availability first.).
2. Add a sync job to `scheduler.service.js` (e.g. every 6h) that, for each `PUBLISHED` post < 30 days old, calls the analytics endpoint with the stored `linkedinPostId`/URN and writes `metrics`.
3. Surface in dashboard charts + a "performance" column in history.

**External:** LinkedIn analytics API (scope-gated — main risk). Falls back to social-action counts if impressions unavailable.

**Complexity:** 3 (mostly the LinkedIn scope/permission uncertainty).
**Time:** 2–3 days (1 day if only social-action counts).

---

### F2. "Best time to post" recommendation
**What:** Suggest optimal publish times per user, derived from their own engagement history (F1) or sensible defaults until enough data exists.

**Why:** Posting time materially affects reach. Users currently guess. Pairs naturally with the existing scheduler + autopilot.

**What it affects:** `autopilot` defaults, schedule dialog (`RescheduleDialog.tsx`, schedule picker), new small `insights.service.js`.

**How:** Aggregate `metrics` by weekday/hour, rank, expose `GET /api/agent/best-times`. Pre-data: ship a static heuristic (Tue–Thu, 8–10am local). Feed the recommendation into the autopilot config UI as a "suggested" badge.

**External:** none (uses F1 data).
**Complexity:** 2 (depends on F1).
**Time:** 1 day.

---

### F3. Content calendar with drag-and-drop
**What:** Upgrade `linkf/src/app/calendar/page.tsx` to a true calendar where scheduled posts can be dragged to new slots (calls existing `reschedule`).

**Why:** The queue is a list; a calendar is the natural mental model for planning a week/month of content. Low backend cost — reschedule already exists.

**What it affects:** Frontend only (`calendar/page.tsx`, a calendar lib). Backend `PATCH /:postId/reschedule` already supports it.

**How:** Use a calendar lib (e.g. FullCalendar or a lightweight custom grid over the existing `ui/calendar.tsx`). On drop → `reschedulePost`. Color-code by status.

**External:** none.
**Complexity:** 2.
**Time:** 1–1.5 days.

---

### F4. Comment / first-comment automation
**What:** Optionally auto-post a first comment (e.g. the link, the hashtags, a "follow for more") right after the main post publishes.

**Why:** LinkedIn rewards putting links in the first comment instead of the post body (link-in-body suppresses reach). This is a known growth tactic.

**What it affects:** `linkedin.service.js` (add `createComment`), `Post` model (`firstComment` field), publish paths in `agent.service.js` + scheduler.

**How:** After `publishPost`/`publishCarouselPost` returns the post URN, call LinkedIn `rest/socialActions/{urn}/comments` with the stored `firstComment`. Make it best-effort (log on failure, don't fail the post).

**External:** LinkedIn social actions API (same `w_member_social` scope).
**Complexity:** 2.
**Time:** 1 day.

---

### F5. Multi-LinkedIn-account support (per user)
**What:** Let one app user connect and post to multiple LinkedIn accounts/pages, switching between them.

**Why:** Agencies / people managing a personal + company page need this. Today the data model is keyed by a single `linkedinUserId` per JWT.

**What it affects:** This is **architectural** — `Token` (already keyed by `linkedinUserId`, good), `User.linkedinUserId` (becomes an array / "active account"), JWT payload, `requireLinkedIn`, every `linkedinUserId` filter, frontend account switcher.

**How:** Introduce an `accounts` array on `User`; add an "active account" selector that the frontend sends (header or in JWT on switch). Most service methods already take `linkedinUserId` as a param, so the blast radius is the auth/JWT layer + UI, not the services.

**External:** none (reuses existing OAuth).
**Complexity:** 4.
**Time:** 3–4 days.

---

## Tier 2 — Strong value, medium effort

### F6. Background job queue for generation (BullMQ + Redis)
**What:** Move carousel/image/post generation off the request thread into a job queue with workers. (Already designed in `docs/SCALING_RENDER_PIPELINE.md` step 4.)

**Why:** Generation is 10–40s and currently holds an HTTP connection open → client timeouts, lost work on deploy/crash, no retries, no horizontal scale. This is both a **feature** (job status UI, retries) and an **optimization** (covered in `02-OPTIMIZATIONS.md`).

**What it affects:** New `queue.js`, `worker.js` process, controllers become producers (return `202 + jobId`), frontend switches from "await" to "enqueue + poll `GET /jobs/:id`".

**How:** See `02-OPTIMIZATIONS.md` → "Background job queue". BullMQ + Redis; workers reuse `AgentService.generateCarousel` etc.

**External:** Redis instance.
**Complexity:** 4.
**Time:** ~1 day.

---

### F7. A/B variant generation
**What:** Generate 2–3 variants of a post (different hooks/angles) in one go; user picks the winner.

**Why:** First draft is rarely the best. Variants give choice without re-running the whole flow N times manually. Synergizes with the existing `generateHooks` tool.

**What it affects:** `generateDraft` (loop the writer stage N times, or one prompt asking for N variants), `Post` model (or transient — return variants, persist only the chosen one), `PostReviewEditor.tsx`.

**How:** Cheapest: one LLM call returning a JSON array of N variants (reuses the writer prompt with "produce N distinct angles"). UI shows tabs; "use this" saves the chosen variant as the post. Watch credit cost — N× output tokens.

**External:** none.
**Complexity:** 3.
**Time:** 1.5–2 days.

---

### F8. Brand voice / persona profiles
**What:** Let the user define a persistent voice ("blunt staff engineer", "warm mentor", sample posts) that's injected into the writer prompt.

**Why:** The biggest quality lever after research. Today the voice is hard-coded in `systemPrompts.js`. A per-user persona makes output feel like *them*, not generic-practitioner.

**What it affects:** New `VoiceProfile` model (or a field on `User`/`Autopilot`), prompt assembly in `agent.service.js`/`systemPrompts.js`, a settings UI.

**How:** Store a `voiceProfile` string + optional few-shot example posts. Prepend to writer/humanizer system prompts. Optionally derive a profile automatically from the user's past high-performing posts (needs F1).

**External:** none.
**Complexity:** 3.
**Time:** 2 days.

---

### F9. Idea/topic bank + recurring series
**What:** A saved backlog of topic ideas the user (or trending fetch) accumulates, plus "series" (e.g. "Postgres tips, every Monday").

**Why:** Autopilot currently picks from trending only. A topic bank gives the user editorial control over what autopilot draws from, and series enable themed consistency.

**What it affects:** New `Idea`/`Series` model, autopilot `pickTopic` (draw from bank before trending), a backlog UI.

**How:** CRUD for ideas; `pickTopic` prefers unused bank ideas, falls back to trending (existing logic). Series = a tagged subset with its own schedule.

**External:** none.
**Complexity:** 3.
**Time:** 2 days.

---

### F10. Image carousel editor (reorder / regenerate single slide / edit captions live)
**What:** In-app editor to reorder slides, regenerate one slide's image, and live-preview before publishing.

**Why:** Today carousel slides are generated and largely fixed; `applyCarouselEdits` preserves images by index but there's no rich editing. Carousels are the highest-effort artifact — editing control raises quality and reduces wasted regenerations.

**What it affects:** New endpoint "regenerate slide N", `agent.service.js` (per-slide render extracted from `generateCarousel`'s loop), `CarouselPreview.tsx`/`LinkedInCarouselPreview.tsx`.

**How:** Extract the per-slide render block (lines ~1173–1203 of `agent.service.js`) into a reusable `renderOneSlide(post, i)`; expose `POST /:postId/slide/:index/regenerate`. Frontend drag-reorder updates `slides[]` order (images follow by `imageFileId`).

**External:** Drive (existing), render pool (existing).
**Complexity:** 3.
**Time:** 2–3 days.

---

## Tier 3 — Big bets / higher effort

### F11. Multi-platform publishing (X/Twitter, Threads, Mastodon)
**What:** Publish the same (or reformatted) content to other networks.

**Why:** Content repurposing is the highest-leverage growth move. The generation pipeline is platform-agnostic; only the publish + formatting layer is LinkedIn-specific.

**What it affects:** Abstract `linkedin.service.js` into a `platforms/` interface (`publish`, `uploadMedia`, formatting rules per platform); `Token` model already has a `platform` field (foresighted); `Post` gains `targets[]`.

**How:** Define a `Publisher` interface; implement per platform. Reuse OAuth pattern from `auth.controller.js`. Per-platform formatting (X has 280 chars, no Unicode-bold quirk, etc.).

**External:** Each platform's OAuth + API.
**Complexity:** 5.
**Time:** 1–2 weeks (1–2 days per additional platform after the abstraction).

---

### F12. Self-improving content loop (RL-from-engagement)
**What:** Feed F1 engagement data back into generation — bias topic selection, hooks, and voice toward what historically performed for this user.

**Why:** Turns the tool from "generator" into "growth system". This is the long-term moat.

**What it affects:** `analytics.service.js`, autopilot `pickTopic`, writer prompt assembly, a scoring model.

**How:** Start simple — a heuristic scorer (engagement per topic-cluster / format) that re-ranks trending topics and selects post types. Later: embed past posts, correlate features with engagement, inject "what worked" exemplars into the prompt (few-shot).

**External:** none beyond F1.
**Complexity:** 5.
**Time:** 1–2 weeks.

---

### F13. Team / workspace + roles
**What:** Multiple app users collaborating on one brand's queue with roles (writer drafts, approver publishes).

**Why:** Moves toward a sellable B2B product. The autopilot "approval" mode already hints at an approval workflow.

**What it affects:** New `Workspace`/membership models, authorization layer (today auth is per-user), every data query gains a workspace scope, frontend.

**How:** Add `workspaceId` to `Post`/`Autopilot`/`Token`; role-based middleware extending `requireAuth`. Approval queue becomes shared.

**External:** none.
**Complexity:** 5.
**Time:** 1–2 weeks.

---

## Quick-reference matrix

| # | Feature | Tier | Complexity | Time | Key dependency |
|---|---------|------|-----------|------|----------------|
| F1 | Post analytics sync | 1 | 3 | 2–3 d | LinkedIn analytics scope |
| F2 | Best-time-to-post | 1 | 2 | 1 d | F1 |
| F3 | Drag-drop calendar | 1 | 2 | 1–1.5 d | — |
| F4 | First-comment automation | 1 | 2 | 1 d | LinkedIn social actions |
| F5 | Multi-LinkedIn accounts | 1 | 4 | 3–4 d | auth/JWT refactor |
| F6 | Job queue (BullMQ) | 2 | 4 | 1 d | Redis |
| F7 | A/B variants | 2 | 3 | 1.5–2 d | credit cost |
| F8 | Brand voice profiles | 2 | 3 | 2 d | — |
| F9 | Topic bank / series | 2 | 3 | 2 d | — |
| F10 | Carousel slide editor | 2 | 3 | 2–3 d | Drive, render pool |
| F11 | Multi-platform publish | 3 | 5 | 1–2 wk | per-platform OAuth |
| F12 | Self-improving loop | 3 | 5 | 1–2 wk | F1 |
| F13 | Teams / workspaces | 3 | 5 | 1–2 wk | authz refactor |

**Recommended order:** F1 → F2 → F4 → F3 (close the engagement loop + cheap wins) → F8 → F7 (quality) → F6 (scale, also in optimizations) → F10 → then the Tier 3 bets based on whether the product goes B2C-growth (F12) or B2B (F13/F5/F11).
