# LinkedIn Automator — Feature Roadmap

> Candidate features we can build next, each with: **what** it is, **why** we need it, **what it affects**, **how** to implement it (files touched, external pieces), **complexity**, and a rough **time** estimate.

The estimates assume one developer already familiar with this codebase. "Complexity" is a 1–5 engineering-difficulty score (1 = trivial, 5 = hard/architectural).

Current capabilities (baseline — already built, do NOT re-list as features):
- Text post generation (Claude 3-pass pipeline / Groq 1-pass), Tavily research, hashtags
- Carousel generation (text + image slides), Drive-hosted slide images, PDF document publishing
- Cover image generation (SVG infographic + diffusion fallback)
- **Color themes** incl. gradient themes — Glow Gradient (`gradient_mesh`), Geo Shapes (`gradient_geo`), Mesh Gradient (`gradient_aurora`) — each with a pickable gradient color preset; Mesh Gradient also has a blob-placement layout (corners / bloom / band / mesh)
- **Font style pairing** (5 presets: Classic / Friendly / Editorial / Bold / Tech) for images + carousels — each preset is a heading + body font pair, bundled and rendered server-side; see **F14** below
- Autopilot (per-user scheduled auto-generation, approval or auto-publish)
- Scheduling + per-minute scheduler, manual posts (Prompt Studio), AI hooks/transform tools
- Shared Anthropic credit ledger, LinkedIn OAuth + publish (text/image/document)
- Background job queue (in-process default, auto-upgrades to BullMQ+Redis) — F6 below

---

## Tier 1 — High value, low/medium effort

### F1. Post analytics & engagement sync — ✅ DONE (built; live data needs a LinkedIn product approval)
**Status:** Implemented end-to-end with graceful degradation.
- **Scope:** `auth.controller.js` now requests `openid profile w_member_social r_member_social`.
- **Model:** `Post.metrics` subdoc `{ likes, comments, shares, available, reason, lastSyncedAt }`.
- **Service:** `analytics.service.js` — `fetchSocialActionCounts` (GET `/rest/socialActions/{urn}` → likes + comments), `syncPost`, `syncUserPosts`, `syncAllDuePosts`, plus F2 `getBestTimes`. Failures are classified (`no_scope` / `unsupported` / `error`) and stored, never thrown.
- **Scheduler:** background sync every 6h (+30s after boot) via `scheduler.service.js`.
- **API:** `POST /agent/analytics/sync` (manual), `GET /agent/best-times`. History returns `metrics`.
- **UI:** History → "Sync analytics" button; each published post shows likes/comments **or** an honest "unavailable" message (with the reason). Impressions are explicitly noted as LinkedIn-only.
- **Cred gating:** likes/comments only appear once `r_member_social` is approved on the LinkedIn app **and** the user reconnects LinkedIn (see `CREDENTIALS.md`). Until then everything runs and shows "unavailable" — no crash, no fabricated numbers. **Impressions/CTR remain impossible** for personal profiles (LinkedIn platform limit).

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

### F2. "Best time to post" recommendation — ✅ DONE
**Status:** Implemented in `analytics.service.js#getBestTimes` + `GET /agent/best-times`. Aggregates the user's engaged posts by weekday/hour (likes+comments) once there are ≥4 data points; otherwise returns the static heuristic (Tue–Thu ~9 AM). Surfaced as a **"Best time:"** hint in the schedule panel of `PostReviewEditor` (fetched lazily when the user enters schedule mode). Works immediately on the heuristic; sharpens automatically as F1 data accrues.

**What:** Suggest optimal publish times per user, derived from their own engagement history (F1) or sensible defaults until enough data exists.

**Why:** Posting time materially affects reach. Users currently guess. Pairs naturally with the existing scheduler + autopilot.

**What it affects:** `autopilot` defaults, schedule dialog (`RescheduleDialog.tsx`, schedule picker), new small `insights.service.js`.

**How:** Aggregate `metrics` by weekday/hour, rank, expose `GET /api/agent/best-times`. Pre-data: ship a static heuristic (Tue–Thu, 8–10am local). Feed the recommendation into the autopilot config UI as a "suggested" badge.

**External:** none (uses F1 data).
**Complexity:** 2 (depends on F1).
**Time:** 1 day.

---

### F3. Content calendar with drag-and-drop — ✅ DONE
**Status:** Implemented in `linkf/src/app/calendar/page.tsx` using native HTML5 drag-and-drop (no new dependency). Scheduled post chips are `draggable`; dropping on a day cell reschedules via the existing `reschedulePost` endpoint, **keeping the original time-of-day** and only changing the date. Past-day drops are rejected with a toast; the hovered day highlights as a drop target. Published/draft chips are not draggable.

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

### F6. Background job queue for generation (BullMQ + Redis) — ✅ DONE (Redis optional)
**Status:** Implemented with a dual backend so it needs **no infra to use**: an **in-process** queue by default (zero setup) that auto-upgrades to **BullMQ + Redis** when `REDIS_URL` + `bullmq`/`ioredis` are present. Controllers (`generate`, `carousel/generate`, `image-variants`) now return `202 + { jobId }`; clients poll `GET /agent/jobs/:id` for `status/progress/result`. Frontend `api.ts` wrappers enqueue→poll transparently (same return types) and surface a live progress bar. Full write-up: **`F6_BACKGROUND_JOBS.md`**.

**What:** Move carousel/image/post generation off the request thread into a job queue with workers. (Already designed in `docs/SCALING_RENDER_PIPELINE.md` step 4.)

**Why:** Generation is 10–40s and currently holds an HTTP connection open → client timeouts, lost work on deploy/crash, no retries, no horizontal scale. This is both a **feature** (job status UI, retries) and an **optimization** (covered in `02-OPTIMIZATIONS.md`).

**What it affects:** New `queue.js`, `worker.js` process, controllers become producers (return `202 + jobId`), frontend switches from "await" to "enqueue + poll `GET /jobs/:id`".

**How:** See `02-OPTIMIZATIONS.md` → "Background job queue". BullMQ + Redis; workers reuse `AgentService.generateCarousel` etc.

**External:** Redis instance.
**Complexity:** 4.
**Time:** ~1 day.

---

### F7. A/B variant generation — ✅ DONE (text post, carousel, image; user-toggled)
**Status:** Implemented across all three surfaces, each with an explicit user toggle (default = single, so no extra cost unless opted in):
- **Text post** (`GenerateForm` + `generate/page.tsx`): a "Variants" selector (Single / 2 / 3). N drafts are generated in parallel (`Promise.allSettled`), shown as Variant A/B/C tabs; the chosen one is kept on publish/schedule and the others are deleted. Cost note shown in-UI (N× generation, credit on Claude).
- **Carousel** (`carousel/page.tsx`): same "Variants" selector → N decks → deck tabs; regenerate replaces only the active deck; unpicked decks deleted on publish/schedule/discard.
- **Image** (`PostReviewEditor` + new backend): a "Variants" panel lets the user **pick up to 3 distinct themes to compare** (one cover per theme → genuinely different looks, fixing the "all variants looked the same" issue), OR pick a single theme and generate **N variations of it**. Candidates are produced **without committing** (`POST /:postId/image-variants` → `AgentService.generateImageVariants`, accepts `themes[]` or `count`), shown as a labelled thumbnail grid; clicking one commits it and adopts that theme (`POST /:postId/set-image` → `setPostImage`). Spend tracked at generation time.

**Known cost/cleanup caveat:** unpicked image variants stay on Google Drive (small storage leak; not referenced by any post). Unpicked text/carousel drafts are deleted client-side best-effort. A future Drive GC pass could reclaim orphaned variant images.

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

### F9. Idea/topic bank + recurring series — ✅ DONE
**Status:** Implemented end-to-end. A per-user **idea bank** the user accumulates, plus **recurring series** that give a theme its own weekday rhythm — and autopilot now draws from the bank **before** trending.
- **Models:** new `Idea` (`title`, `notes`, `series` ref, `status` active/used/archived, `priority`, `postType`, `origin`, `usedCount`/`lastUsedAt`/`lastPost`) and `Series` (`name`, `description`, `active`, `daysOfWeek`, `color`) — all `linkedinUserId`-scoped.
- **Service:** `ideas.service.js` — owner-scoped CRUD for both, plus the autopilot hooks `pickNextIdea(userId, localDay)` (prefers an active idea from a series scheduled for today, else the highest-priority/oldest active idea) and best-effort `markUsed`. Deleting a series **detaches** its ideas (keeps the backlog) rather than deleting them.
- **API:** new `/api/ideas` router — `GET/POST /`, `PATCH/DELETE /:ideaId`, and `GET/POST/PATCH/DELETE /series[/:seriesId]` (all `requireAuth + requireLinkedIn`). Validated in `zodSchemas.js`.
- **Autopilot integration:** `pickTopic` now returns `{ topic, ideaId, notes, postType }` — idea bank wins first, trending is the fallback (extracted to `pickTrendingTopic`, logic unchanged). `runOne` threads the idea's **notes → brief** (grounds the draft in what the user meant) and **postType override**, then marks the idea used once a draft exists (before publish, so a publish failure can't re-pick it).
- **UI:** new `linkf/src/app/ideas/page.tsx` (nav: **Idea Bank**) — add/edit/archive/delete ideas with status filters, series tagging, priority; create series with per-weekday preference toggles and an active/paused switch. Types + CRUD wrappers in `api.ts`.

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

### F14. Font style (typography) selection for images & carousels — ✅ DONE
**Status:** Implemented end-to-end across every image/PDF surface, with a live in-app preview.

**What:** Let the user pick the **typeface** of the generated image and carousel, not just the colors. A choice is a curated **pair** — a display font for headings/labels/numbers + a readable font for body/bullets. Code blocks always stay monospace. Five presets:

| Preset | Heading font | Body font | Feel |
|--------|--------------|-----------|------|
| Classic | Inter | Inter | Clean modern sans (default) |
| Friendly | Poppins | Poppins | Rounded, approachable |
| Editorial | Playfair Display | Lora | Elegant serif, magazine |
| Bold | Montserrat | Inter | Strong display headlines |
| Tech | Space Grotesk | Inter | Modern techy headings |

**Why we needed it:** Before this, every image/carousel used one hard-coded font (Arial/system sans). Typography is a big part of "does this look designed". One dropdown lets a user match the look to their brand without us asking them to style each element — the user's exact concern ("we can't ask for each and everything") is handled by the heading/body pairing: **one pick styles the whole artifact consistently.**

**Current state (after this feature):** `fontStyle` (default `'classic'`) is chosen in the UI and flows through generation → is stored on the post/autopilot config → applied at render time.

**What it affects:**
- **Backend:** new `constants/fonts.js` (presets + bundled `.ttf` files + the resvg font option); both renderers (`infographic.service.js`, `carouselSlide.service.js`) split text into heading-font vs body-font; the Claude SVG prompt (`systemPrompts.js`) is told which families to use; `agent.service.js` threads `fontStyle` through `generatePostImage` / `generateDraft` / `generateCarousel` / `generateImageVariants` / `renderCarouselToPdf`; persisted on `Post.fontStyle` + `Autopilot.fontStyle`; validated in `zodSchemas.js`; threaded in `agent.controller.js`; honoured by `autopilot.service.js`.
- **Frontend:** new `FontPicker.tsx` (tile preview rendered in each preset's real fonts); wired into `GenerateForm`, `carousel/page.tsx`, `autopilot/page.tsx`, `PostReviewEditor.tsx`; types + plumbing in `api.ts`; preview-only Google-Fonts `<link>` in `layout.tsx`.

**How it works (important detail):** resvg (our SVG→PNG renderer) does **not** read the OS font menu like a browser. So we **bundle the actual font files** (`linkb/src/assets/fonts/`, 10 static weights, ~440 KB total) and load them into every render. This makes the chosen font render **identically on any server** (the Windows dev box and the Linux prod box produce the same pixels). Preview in the browser uses Google Fonts purely for the picker tiles.

**Glyph-safety (no broken boxes):** the bundled fonts are *latin subsets*, so a character the AI emits that isn't in the font (en-dash `–`, a non-breaking/thin space, curly quotes, `→`, an emoji) would otherwise render as a "tofu" box (▯). A normalization pass at the single text choke-point maps those to safe equivalents (`–`→`-`, `…`→`...`, `→`→`->`, fancy spaces→space, curly quotes→straight) and drops anything still outside the safe set — so **no preset can ever show a broken glyph**, and the user never has to regenerate for that. The carousel footer's heart/arrow are drawn as SVG shapes (not glyphs) for the same reason.

**Does it affect content quality?** **No.** This is purely a *rendering* concern — it changes how text is drawn in the image/PDF, never what the AI writes. The post caption (LinkedIn feed text) is unaffected.

**Optimization note:** fonts are read into buffers **once per worker** and reused on every render (no per-render disk I/O); ~440 KB resident. Pure string ops for glyph-safety. Adds negligible weight — see `02-OPTIMIZATIONS.md` → **O12**.

**LinkedIn policy:** no new LinkedIn API calls; rendering only. All bundled fonts are **SIL Open Font License** (Inter, Poppins, Playfair Display, Lora, Montserrat, Space Grotesk, JetBrains Mono) → legal to bundle and redistribute. Fully compliant.

**External:** none at runtime (fonts are vendored into the repo).
**Complexity:** 3. **Time:** ~1 day (built).

---

## Quick-reference matrix

| # | Feature | Tier | Complexity | Time | Key dependency | Status |
|---|---------|------|-----------|------|----------------|--------|
| F1 | Post analytics sync | 1 | 3 | 2–3 d | LinkedIn analytics scope | ✅ done (data needs cred) |
| F2 | Best-time-to-post | 1 | 2 | 1 d | F1 | ✅ done |
| F3 | Drag-drop calendar | 1 | 2 | 1–1.5 d | — | ✅ done |
| F4 | First-comment automation | 1 | 2 | 1 d | LinkedIn social actions | ⬜ |
| F5 | Multi-LinkedIn accounts | 1 | 4 | 3–4 d | auth/JWT refactor | ⬜ |
| F6 | Job queue (BullMQ) | 2 | 4 | 1 d | Redis | ✅ done (Redis optional) |
| F7 | A/B variants | 2 | 3 | 1.5–2 d | credit cost | ✅ done |
| F8 | Brand voice profiles | 2 | 3 | 2 d | — | ⬜ |
| F9 | Topic bank / series | 2 | 3 | 2 d | — | ✅ done |
| F10 | Carousel slide editor | 2 | 3 | 2–3 d | Drive, render pool | ⬜ |
| F11 | Multi-platform publish | 3 | 5 | 1–2 wk | per-platform OAuth | ⬜ |
| F12 | Self-improving loop | 3 | 5 | 1–2 wk | F1 | ⬜ |
| F13 | Teams / workspaces | 3 | 5 | 1–2 wk | authz refactor | ⬜ |
| F14 | Font style (typography) for images/carousels | 1 | 3 | ~1 d | bundled fonts | ✅ done |

**Legend:** ✅ done · 🟡 in progress (started, blocked/deferred) · ⬜ not started.

**Recommended order:** F1 → F2 → F4 → F3 (close the engagement loop + cheap wins) → F8 → F7 (quality) → F6 (scale, also in optimizations) → F10 → then the Tier 3 bets based on whether the product goes B2C-growth (F12) or B2B (F13/F5/F11).

---

## Session changelog (font style + glyph-safety)

### FEATURE — font style (typography) for images & carousels (F14)
Added a 5-preset font picker (heading+body pairs) to the generate, carousel, autopilot, and review surfaces. Fonts are bundled and rendered server-side via resvg so output is identical on any host. Stored on `Post.fontStyle` / `Autopilot.fontStyle`, threaded through the whole generation path. Full detail in **F14** above.

### BUGFIX — "tofu" boxes (▯) in rendered text for some fonts
**Symptom (reported):** with the Tech preset, some slides showed a box glyph where a character should be — e.g. `Garbage▯collection` (a non-breaking/thin space) and `3▯4×` (an en-dash in `3–4×`).

**Root cause:** the bundled fonts are *latin subsets* and don't contain every character the AI emits. resvg draws a missing glyph as a tofu box. Two hard-coded glyphs in the carousel footer (`♥`, `→`) were also missing from the subsets.

**Fix (no heavier fonts):**
1. A codepoint-based normalization pass in `infographic.service.js` (`sanitizeRenderText`, applied inside `esc()` — the single point every text node passes through, shared by both renderers) maps typographic specials to glyphs the fonts have (`–`→`-`, `…`→`...`, `→`→`->`, fancy spaces→space, curly quotes→straight) and drops anything still outside the safe Latin set (emoji/CJK/leftover symbols) so nothing can tofu.
2. The Claude freehand SVG path also gets its `<text>` nodes sanitized (`sanitizeSvgTextNodes`).
3. The footer heart/arrow are now drawn as **SVG shapes**, not font glyphs.

Verified: brutal mixed-glyph input rendered through all 5 presets × infographic + dev-poster + cover/content/cta slides — zero unsafe glyphs survive, everything rasterizes. **Content quality is unaffected** (rendering-only change).

---

## Session changelog (bug fix + download)

### BUGFIX — carousel publishes caption only, no error (silent drop)
**Symptom (reported):** once, a carousel's caption posted to LinkedIn but the document (slides) did not, and **no error surfaced** — suspected network or size issue swallowed silently.

**Root cause:** `LinkedInService.publishDocumentPost` (in `linkedin.service.js`) did `initializeUpload → PUT bytes → create post` with **no wait for document processing**. LinkedIn processes uploaded documents asynchronously. If the post is created while the document is still `PROCESSING` / `WAITING_UPLOAD`, LinkedIn publishes the **commentary (caption) without the media** and returns `201` with no error. The carousel just vanishes. A 0-byte / corrupt render or an over-limit PDF produced the same silent text-only post.

**Fix (`linkedin.service.js`):**
1. **Validate the PDF before upload** — reject empty (non-Buffer / 0-byte) and over-limit (>100 MB) buffers with a clear error → post is marked `FAILED`, not silently text-only.
2. **Validate the PUT** — `validateStatus: () => true` + explicit non-2xx check, so a failed byte upload throws instead of slipping through.
3. **Wait for `AVAILABLE`** — new `waitForDocumentReady()` polls `GET /rest/documents/{urn}` (12 × 2.5s) until status is `AVAILABLE` before creating the post. Terminal `PROCESSING_FAILED` aborts early; timeout throws. **This is the core fix** — the post is only created once LinkedIn confirms the document is ready, so the carousel can never be dropped silently again.

Render output is always a `Buffer` (`renderPool` wraps every result in `toBuf`), so the Buffer guard never false-fails.

### FEATURE — download generated image / carousel PDF
- **Cover image** (`PostReviewEditor`): a **Download** button on the cover image fetches the Drive bytes via the backend proxy and saves with the correct extension inferred from the real MIME type (`downloadDriveImage` in `api.ts`).
- **Carousel PDF** (`carousel/page.tsx`): a **Download PDF** button renders the deck (with current unsaved caption/slide edits) server-side and streams it back as `application/pdf` attachment — the *same* document that would be published. New endpoint `POST /:postId/carousel-pdf` → `downloadCarouselPdf` controller → `AgentService.renderCarouselToPdf` (no publish, no persist).

---

## LinkedIn policy / ToS compliance review

Scope: does anything in this project violate LinkedIn's Terms, API Terms, or Professional Community Policies? Reviewed the publish path, OAuth, automation (autopilot/scheduler), and the new features above.

### ✅ Compliant — built on the official API the intended way
- **All publishing uses the official LinkedIn REST API** (`/rest/posts`, `/rest/images`, `/rest/documents`) with proper OAuth 2.0 (`w_member_social`) and member consent. No scraping, no headless-browser automation, no unofficial endpoints — these are the practices LinkedIn actually bans.
- **Posting on the member's own behalf, with their token.** Autopilot/scheduler publish to the connecting user's own profile only. This is the supported use case for `w_member_social`.
- **F7 variants / F3 calendar / downloads** introduce no new LinkedIn calls except the carousel document-status GET (an official, documented endpoint) — all compliant.
- **F14 font style** adds **no LinkedIn calls at all** — it only changes how text is rasterized into the image/PDF. All bundled fonts are **SIL Open Font License**, so vendoring/redistribution is legal. The glyph-safety pass only normalizes how characters are *drawn*; it does not alter the post caption or fabricate content. Fully compliant.
- **Tokens stored encrypted**; refresh handled per LinkedIn's OAuth flow.

### ⚠️ Watch items — allowed, but stay inside the lines
1. **Automated / scheduled publishing (autopilot auto-publish).** Publishing via API on a schedule is permitted, BUT LinkedIn's Professional Community Policies prohibit **spam, inauthentic, and high-volume automated content**. Keep autopilot frequency human-realistic (the current per-user daily-ish cadence is fine); do **not** add high-frequency bulk posting. Auto-published AI content should still be the user's genuine voice/decision.
2. **AI-generated content authenticity.** LinkedIn allows AI-assisted content but expects it to be authentic and not misleading. The existing content-quality guard (no fabricated stats — see project memory) is also a *policy* safeguard, not just quality. Keep it.
3. **`r_member_social` for F1 (next session).** Reading social actions is allowed **only** with the granted scope + product approval + member consent. Do not attempt to infer/scrape metrics the API doesn't return. Impressions for personal posts must remain "unavailable", never estimated-and-presented-as-real.
4. **Rate limits.** The new document-status polling adds GETs per carousel publish (≤12). Well within limits, but if carousel volume grows, respect LinkedIn's throttling (back off on 429).
5. **First-comment automation (F4, not built).** When built, auto-commenting is supported via social-actions API but is exactly the kind of feature LinkedIn watches for spam — keep it opt-in and one comment per post.

### ❌ Do not build
- Auto-liking / auto-following / auto-connecting / auto-DMing other members, scraping profiles or feeds, or any engagement automation toward **other** users' content. These violate the User Agreement and the API Terms and risk app/account bans. Nothing in the current codebase does this — keep it that way.

**Verdict:** Current project (incl. this session's changes — F14 font style + glyph-safety) is within LinkedIn policy. The only live caution is keeping autopilot volume/authenticity human-realistic, and gating F1 behind real scope/consent rather than fabricated metrics.
