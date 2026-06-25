# LinkedIn Automator — Complete Architecture & Flow

> Exhaustive, current map of everything the system does: every flow, the logic, the files it lives in, the external services and how we connect to them, and what edge cases each step guards against. Reflects the code as of this writing (newer than `docs/PROJECT_EXPLAINED.md`, which predates carousels/images/autopilot/credit).

---

## 0. Bird's-eye view

```
┌────────────────────────────────────────────────────────────────────────┐
│                         FRONTEND  (linkf — Next.js 14)                    │
│  Dashboard · Generate · Carousel · Calendar · Queue · History · Autopilot│
│  · Settings · Prompt Studio        (static export in linkf/out)          │
└───────────────────────────────┬──────────────────────────────────────────┘
                                │  HTTPS + httpOnly cookies (axios, withCredentials)
                                ▼
┌────────────────────────────────────────────────────────────────────────┐
│                      BACKEND  (linkb — Express, one process)              │
│  app.js  → routes → controllers → services                               │
│  setInterval scheduler (every 60s) : publish due posts + autopilot       │
│  Piscina worker pool : resvg / pdfkit rasterization (off main thread)    │
└──┬──────────┬───────────┬──────────┬──────────┬───────────┬─────────────┘
   │          │           │          │          │           │
   ▼          ▼           ▼          ▼          ▼           ▼
 MongoDB   Anthropic    Groq      Tavily    HuggingFace   Google Drive   LinkedIn
 (Atlas)   Claude API  (free LLM) Search   /Pollinations   (image host)   REST API
                                           (diffusion img)
```

**Process model:** a single Node process serves the API, runs the per-minute scheduler, and owns a Piscina worker-thread pool for CPU-heavy rendering. MongoDB is the only persistent store. All other services are stateless HTTP integrations.

**Entry points:**
- `src/server.js` — boots: `connectDB()` → `startScheduler()` → `app.listen(PORT)`. Installs `unhandledRejection`/`uncaughtException` handlers.
- `src/app.js` — Express app: CORS (credentials, origin = `FRONTEND_URL`), `express.json({limit:'5mb'})`, cookie-parser, `/health`, mounts `/api/auth`, `/api/agent`, `/api/credit`, 404 + global error handler.

---

## 1. Directory / responsibility map (backend)

| Path | Responsibility |
|------|----------------|
| `src/server.js` | Process bootstrap, scheduler start, crash handlers |
| `src/app.js` | Middleware stack + route mounting |
| `src/config/db.js` | Mongoose connection |
| `src/config/anthropic.js` | `ChatAnthropic` wrapper + retry (rate-limit **and** transient network) |
| `src/config/llm.js` | Provider abstraction: `getLLM` (claude/Groq), `llmDirect`, `groqChat` (retry), model map, `resolveProvider` |
| `src/config/pricing.js` | Anthropic token→USD cost (`costOfUsage`), per-model rates, cache-pricing math |
| `src/constants/systemPrompts.js` | All system prompts (writer/critic/humanizer/hashtag/trending/infographic/carousel) + `COLOR_THEMES` |
| `src/constants/gradients.js` | Gradient presets + `resolveGradient` (theme key↔name gotchas) |
| `src/controllers/*` | HTTP request/response handling, zod parsing, error mapping |
| `src/middleware/auth.js` | `requireAuth` (verify JWT cookie), `requireLinkedIn` (must have linked account) |
| `src/middleware/upload.js` | multer single-image upload (memory storage) |
| `src/models/*` | Mongoose schemas: Post, User, Token, Autopilot, CreditUsage, TrendingCache |
| `src/routes/*` | Route → controller wiring |
| `src/services/agent.service.js` | **Core**: post + carousel + image generation, publish/schedule, trending, manual, AI tools |
| `src/services/autopilot.service.js` | Per-user scheduled auto-generation, topic picking, due-firing |
| `src/services/scheduler.service.js` | `setInterval` tick: publish due posts + autopilot |
| `src/services/linkedin.service.js` | OAuth token exchange/refresh, image/document upload, publish |
| `src/services/googleDrive.service.js` | Drive upload/download/delete (cached OAuth client + retry) |
| `src/services/huggingface.service.js` | FLUX diffusion image gen (HF router → Pollinations fallback) |
| `src/services/infographic.service.js` | Code-driven SVG infographic builder + helpers (`iconSvg`, `esc`, `wrap`, `tspans`) |
| `src/services/carouselSlide.service.js` | Code-driven cohesive carousel **slide** SVG (image-style) |
| `src/services/carousel.service.js` | PDF builders: `renderImageCarouselPdf`, `renderCarouselPdf` (text) |
| `src/services/renderPool.service.js` | Piscina pool wrapper (`rasterize`, `imageCarouselPdf`, `textCarouselPdf`) with inline fallback |
| `src/services/credit.service.js` | Shared Anthropic spend ledger (atomic `$inc`) |
| `src/workers/render.worker.js` | Worker-thread entry: resvg rasterize / pdfkit PDF |
| `src/utils/encryption.js` | AES-256-GCM encrypt/decrypt for LinkedIn tokens |
| `src/validations/zodSchemas.js` | Request body validation schemas |

---

## 2. Data model (MongoDB collections)

### User (`models/User.js`)
`email` (unique, lowercased), `name`, `password` (bcrypt hash), `linkedinUserId` (sparse index, null until linked), `linkedinPersonUrn`, `refreshTokens[]` (`{tokenHash, createdAt, expiresAt}` — hashed app refresh tokens, max ~5), timestamps.

### Token (`models/Token.js`) — LinkedIn OAuth tokens
`userId`, `linkedinUserId`, `platform:'linkedin'`, `accessToken` (AES-GCM encrypted), `refreshToken` (encrypted or `''` if LinkedIn didn't issue one), `linkedInPersonUrn`, timestamps. Separate from User to limit blast radius and allow future providers (`platform` field is foresighted).

### Post (`models/Post.js`) — the central artifact
- Identity/source: `linkedinUserId` (indexed), `topic`, `mode` (quick/detailed/cron), `source` (manual/autopilot/cron — indexed), `postType`.
- Format: `postFormat` (text/carousel), `slideStyle` (text/image), `slides[]` (`{title, body, imageFileId, imageUrl}`), `documentTitle`, `linkedinDocumentUrn`.
- Content: `brief`, `rawResearch`, `content` (LinkedIn-formatted), `hashtags[]`.
- Lifecycle: `status` (DRAFT/SCHEDULED/PUBLISHED/FAILED), `scheduledAt`, `linkedinPostId`, `errorMessage`.
- Cover image: `imageGoogleDriveId`, `imageGoogleDriveUrl`, `imagePrompt`, `includeImage`, `linkedinImageUrn`.
- Styling: `colorTheme`, `gradientPreset`, `meshLayout`, `brandHandle`.
- Cost attribution: `aiCostUsd`, `aiInputTokens`, `aiOutputTokens`.

**Status lifecycle:**
```
DRAFT ──publish──▶ PUBLISHED
DRAFT ──schedule─▶ SCHEDULED ──(scheduler, time reached)──▶ PUBLISHED
SCHEDULED ──cancel──▶ DRAFT
any publish error ─▶ FAILED (errorMessage set)
DELETE allowed only on DRAFT / FAILED
```

### Autopilot (`models/Autopilot.js`) — per-user automation config
`linkedinUserId` (unique), `enabled`, schedule (`daysOfWeek[]` 0=Sun, `hour`, `minute`, `tzOffset`), `mode` (approval/auto_publish), generation params (`provider`, `postType`, `generateImage`, theme/gradient/mesh/brandHandle, `postFormat`, `slideStyle`, `slideCount`, `captionLength`, `brandHandleType`), and double-fire guards (`lastRunKey` "YYYY-M-D", `lastRunAt`, `lastError`).

### CreditUsage (`models/CreditUsage.js`) — singleton ledger
One doc (`key:'singleton'`). `startingCreditUsd`, `totalSpentUsd`, `totalInput/OutputTokens`, `totalCacheWrite/ReadTokens`, `totalCalls`, `totalPosts`. Updated via atomic `$inc` so concurrent calls never race. Shared across all users because the app uses one Anthropic API key.

### TrendingCache (`models/TrendingCache.js`)
Caches the daily trending-topics fetch (24h TTL, 1h soft-retry on failure) so it costs one API call/day shared by all users.

---

## 3. Authentication & security flows

### 3.1 App login (JWT, files: `auth.controller.js`, `middleware/auth.js`, `utils/encryption.js`)
- **Register** (`POST /api/auth/register`) — gated by `x-register-secret` header; bcrypt-hashes password (12 rounds).
- **Login** (`POST /api/auth/login`) — verifies bcrypt; issues:
  - `access_token` JWT (15 min, payload `{userId, linkedinUserId}`) in an httpOnly cookie.
  - `refresh_token` — random 64-byte hex (NOT a JWT, so it's revocable); SHA-256 hash stored in `User.refreshTokens[]`, raw value in a restricted cookie.
- **Refresh** (`POST /api/auth/refresh`) — hashes the incoming token, matches a stored hash, **rotates** (old invalidated, new issued), returns a fresh access token. Max ~5 concurrent sessions (oldest dropped).
- **`requireAuth`** — verifies the access cookie, sets `req.userId` / `req.linkedinUserId`. **`requireLinkedIn`** — 403 `LINKEDIN_NOT_LINKED` if no linked account.
- Frontend (`lib/api.ts`) has an axios response interceptor: on 401 it silently calls `/refresh` and retries the original request, so a 15-min expiry never logs the user out.

### 3.2 LinkedIn OAuth linking (file: `linkedin.service.js`, `auth.controller.js`)
```
GET /api/auth/linkedin/connect  → build state JWT (5min, carries userId) → redirect to
  https://www.linkedin.com/oauth/v2/authorization?client_id=…&redirect_uri=…
    &scope=openid profile w_member_social&state={stateJWT}
LinkedIn → GET /api/auth/linkedin/callback?code=…&state=…
  → verify state JWT (CSRF guard)
  → POST oauth/v2/accessToken (exchange code → access_token [+ refresh_token if approved])
  → GET api.linkedin.com/v2/userinfo → sub → personUrn = urn:li:person:{sub}
  → Token.findOneAndUpdate(upsert): store encrypt(access_token), encrypt(refresh_token||''), personUrn
  → update User.linkedinUserId → redirect to frontend success
```
- **Token encryption** (`utils/encryption.js`): AES-256-GCM, random 12-byte IV per encryption, auth tag stored — confidentiality + tamper detection. If Mongo leaks, tokens are unreadable without `ENCRYPTION_KEY`.
- **Token refresh** (`refreshAccessToken`): if a refresh token exists, exchange it; on failure fall back to the stored access token. If LinkedIn never issued a refresh token, use the long-lived access token directly.

---

## 4. Text-post generation pipeline (the core)

**Endpoint:** `POST /api/agent/generate` → `agent.controller.generate` → `AgentService.generateDraft` (`agent.service.js:354`).

```
generateDraft(input)
 │ input: { linkedinUserId, mode, topic, postType, brief?, generateImage?,
 │          colorTheme, gradientPreset, brandHandle?, provider?, source }
 │
 ├─0. resolveProvider(provider)        → 'claude' if ANTHROPIC_API_KEY else 'free' (Groq)
 ├─1. new Post({status:'DRAFT',...}).save()      ← row exists immediately
 ├─2. RESEARCH  tavilySearch(query)               → external: Tavily /search (advanced, 5 results, 30s timeout)
 │      rawResearch = "[Source n] title\nURL\ncontent" joined; post.rawResearch saved
 ├─3. WRITE (provider-branched):
 │     • claude → 3 specialised passes, each llm.invoke():
 │         WRITER_SYSTEM_PROMPT     (creative draft)
 │         CRITIC_SYSTEM_PROMPT     (audit: word count, strip hashtags, hook, structure)
 │         HUMANIZER_SYSTEM_PROMPT  (voice; keep structure)
 │     • free   → ONE combined pass on gpt-oss-120b (write+critique+humanize),
 │                maxTokens 2400, + FREE_MODEL_DISCIPLINE block
 │      every call → CreditService.recordLangChain (folds tokens→ledger; $0 for Groq)
 ├─4. FORMAT  applyLinkedInFormatting(text)        ← Unicode quirks (see §9)
 ├─5. HASHTAGS llm.invoke(HASHTAG_SYSTEM_PROMPT)   → JSON parse → regex-scrape fallback → 5 tags
 │      post.content + post.hashtags saved
 ├─6. (optional) IMAGE if generateImage && GOOGLE_DRIVE_CLIENT_ID:
 │      generatePostImage(...) → uploadImage(Drive) → post.imageGoogleDriveId/Url, includeImage=true
 │      (best-effort: failure is caught + logged, post still succeeds)
 └─7. persist post.aiCostUsd/in/out  +  CreditService.incrementPosts(1)  → return post
```

**Provider strategy (`config/llm.js`):** `resolveProvider` falls back gracefully (claude→free if no key, free→claude if no Groq key) so the app never hard-breaks on a missing key. Model map: claude `text`=sonnet-4-5, `svg`=opus-4-8; free `write`=gpt-oss-120b, `text`/`svg`=llama-3.3-70b. Groq counts (prompt+max_tokens) against a per-minute budget → `groqChat` retries 429/503 with `retry-after`, caps max_tokens, and pins `reasoning_effort:'low'` for gpt-oss (else it spends the whole budget "thinking" and returns empty).

**What's guarded:** missing API keys (graceful fallback), unparseable hashtags (two-strategy parse), image failure (non-fatal), Groq rate limits + empty-reasoning trap, transient network errors (retry — §8).

---

## 5. Cover-image generation (`generatePostImage`, `agent.service.js:639`)

Two rendering philosophies, chosen by theme + provider:

```
generatePostImage(topic, firstParagraph, colorTheme, brandHandle, provider, gradientPreset)
 │
 ├─ if theme ∈ DIFFUSION_THEMES (cartoon_doodle) → skip SVG, go straight to diffusion
 │
 ├─ PRIMARY: SVG infographic (crisp text)
 │   • claude → llmDirect writes full SVG freehand (strong spatial reasoning),
 │              system = getSvgInfographicPrompt(theme, gradient); extract <svg>…</svg>
 │   • free   → llmDirect writes ONLY structured JSON content (hard-pinned JSON-only,
 │              2 attempts w/ stricter re-ask); buildInfographicSvg() lays it out in CODE
 │              with fixed positions + text wrapping → weak model can't overflow/overlap
 │   → renderPool.rasterize(svg, 2400, theme.resvgBackground)  ← worker thread (resvg)
 │   → returns PNG buffer + cost
 │
 └─ FALLBACK (SVG failed) / diffusion themes:
     llm.invoke(IMAGE_PROMPT or CARTOON_IMAGE_PROMPT) → image prompt text
     generateImage(prompt)  → huggingface.service.js:
        HF router (FLUX.1-schnell, 4 steps, 1200×627) — retries 503 once
        → on failure, Pollinations (free, no key, FLUX internally)
     → returns JPG/PNG buffer
```
**Why two strategies for "free":** weak open models can't reliably do absolute SVG layout, so we let them produce *content* and render the *layout* deterministically in code (`infographic.service.js`). Claude does the whole SVG itself.

---

## 6. Carousel generation (`generateCarousel`, `agent.service.js:1045`)

**Endpoint:** `POST /api/agent/carousel/generate`.

```
generateCarousel(input)
 │ input: { topic, brief?, slideCount, provider, colorTheme, gradientPreset,
 │          meshLayout, brandHandle, brandHandleType, slideStyle(text|image),
 │          captionLength, source }
 │
 ├─ n = clamp(slideCount, 3..maxSlides)   (image decks capped tighter: 8 vs 10)
 ├─ RESEARCH (light): tavilySearch("topic … key facts 2026", 4)  — try/catch, skipped on fail
 ├─ PLAN+WRITE: llm.invoke(carousel system prompt) → STRICT JSON {caption, slides:[{title,body}]}
 │      safeJsonParse (strips <think>, ```fences, jsonrepair) → map/clamp title≤80 body≤280 → ≥1 slide
 ├─ HASHTAGS: second llm.invoke → 5 tags appended to caption
 │
 ├─ if slideStyle=='image' && GOOGLE_DRIVE_CLIENT_ID:
 │     planCarouselVisuals(topic, slides, provider)  → per-slide {icon,bullets,stat} + shared eyebrow/category
 │     for each slide i (SEQUENTIAL loop):
 │        buildCarouselSlideSvg({title,body,kind:cover|content|cta, icon,bullets,stat}, {theme…,index,total})
 │           ← carouselSlide.service.js: ONE shared design system (palette, accent bar,
 │              slide counter, progress bar; cover→content→cta flow); 1080² canvas
 │        renderPool.rasterize(svg, 2160)            ← worker thread, 2x retina
 │        uploadImage(buffer, "carousel-slide-i.png")← Google Drive (cached client + retry)
 │        s.imageFileId / s.imageUrl set
 │        (per-slide try/catch: one slide failing only drops that image, deck still saved)
 │
 └─ new Post({postFormat:'carousel', slideStyle, slides, content:caption+tags,…}).save()
     + CreditService.incrementPosts(1) → return post
```
**Text-style carousels** skip the image/Drive path entirely — they're rendered to a designed PDF at *publish* time (cheap, local, no upload).

---

## 7. Rendering pipeline (CPU-heavy, off the main thread)

```
agent.service ──rasterize(svg,width,bg)──▶ renderPool.service.js ──▶ Piscina pool
                                              │  (maxThreads = cores-1, idle 30s)
                                              ▼
                                   workers/render.worker.js
                                     task 'rasterize' → resvg .render().asPng()
                                     task 'imagePdf'  → carousel.service.renderImageCarouselPdf
                                     task 'textPdf'   → carousel.service.renderCarouselPdf
```
- **Why a pool:** `resvg.render()` is synchronous native code; `pdfkit` is synchronous JS. On the main thread they block **every** concurrent request + the scheduler tick. The pool spreads them across cores and keeps the event loop free. Output is byte-identical.
- **Inline fallback:** if a worker can't spin up (native addon load failure), `runOrInline` runs the same call on the main thread so a render never hard-fails — it just blocks as before.
- **Buffer coercion:** Piscina structured-clones Buffers into Uint8Arrays across the thread boundary; the worker coerces them back to real Buffers for pdfkit.
- **`sharp`** is NOT in the pool — it already runs async on libuv's threadpool.

**Carousel PDF render at publish (`renderCarouselToPdf`, `agent.service.js:1258`):**
- image style → download each slide's bytes from Drive (`downloadImage`) → `renderPool.imageCarouselPdf(buffers)` (full-bleed pages).
- text style → build each slide through the same designed SVG system → rasterize to PNG pages → PDF; falls back to the simple pdfkit text layout if SVG rasterization fails.

---

## 8. External-call resilience (current state)

| Service | Where | Timeout | Retry | Notes |
|---------|-------|---------|-------|-------|
| Anthropic (Claude) | `config/anthropic.js` | SDK default | rate-limit **+ transient network** (4 attempts, exp backoff) | recently widened to ECONNRESET/socket hang up |
| Groq (free LLM) | `config/llm.js groqChat` | 120s | 429/503 (`retry-after`) **+ network** (wrapped) | recently wrapped axios so network throws retry |
| Tavily | `agent.service.js tavilySearch` | 30s | **none** (carousel catches+skips) | candidate for retry (O3) |
| HuggingFace | `huggingface.service.js` | 120s | 503 once → Pollinations fallback | |
| Google Drive | `googleDrive.service.js` | googleapis default | `withRetry` (3, exp backoff) on create/permissions/download/delete | **cached single OAuth client** → no per-call token storm |
| LinkedIn | `linkedin.service.js` | **none** | none | candidate for timeout + careful retry (O3) |

**Drive auth gotcha (fixed):** previously a fresh `OAuth2` client per call forced a token refresh on `oauth2.googleapis.com/token` for *every* upload/permission/download. Under concurrency (two carousels at once) that burst caused the observed `oauth2.googleapis.com/token failed` errors. Now one cached client reuses the access token until expiry.

---

## 9. LinkedIn formatting quirks (`applyLinkedInFormatting`, `agent.service.js:238`)

LinkedIn's renderer is quirky; we pre-process content:
1. **No markdown bold** — `*text*` markers → Unicode Mathematical Sans-Serif Bold chars (`A`→`𝗔`) which *look* bold because they ARE different code points. (`toBoldUnicode` / `boldUnicodeToMarkers`.)
2. **Backticks truncate** — a literal `` ` `` silently truncates the whole post via the API. We strip all backticks.
3. **Parentheses mangle** — ASCII `()` can trigger LinkedIn's mention/annotation parser. Replaced with fullwidth `（）` that render identically.

---

## 10. Publishing flows (`linkedin.service.js`)

### 10.1 Text / image post (`publishPost`)
```
refreshAccessToken(linkedinUserId)               → valid bearer
if includeImage && imageFileId:
   uploadImageToLinkedIn(fileId):
     POST rest/images?action=initializeUpload    → {uploadUrl, image:URN}
     downloadImage(fileId)  (Drive authed bytes) → PUT uploadUrl (binary)   → image URN
POST rest/posts {author:URN, lifecycleState:PUBLISHED, visibility:PUBLIC,
                 commentary:content, content:{media:{id:imageURN}}? }
  headers: LinkedIn-Version 202605, X-Restli-Protocol-Version 2.0.0
linkedinPostId = response.headers['x-restli-id']   ← ID is in a HEADER, not body
```
Image upload is best-effort: if it fails, the post publishes text-only.

### 10.2 Carousel / document post (`publishDocumentPost`)
```
POST rest/documents?action=initializeUpload → {uploadUrl, document:URN}
PUT uploadUrl  (the rendered PDF bytes, maxBodyLength Infinity)
POST rest/posts {…, content:{media:{id:documentURN, title}}}
```
Driven by `AgentService.publishCarouselPost` → `renderCarouselToPdf` (§7) → `publishDocumentPost`.

### 10.3 Image bytes always pulled via the authenticated Drive API
`downloadImage` uses the Drive API (not the public `lh3.googleusercontent.com` hotlink) because the hotlink is rate-limited / 429s under load. The public `viewUrl` is only for the in-app `<img>` preview / proxy.

---

## 11. Scheduling & automation

### 11.1 Per-minute scheduler (`scheduler.service.js`)
`startScheduler()` sets `setInterval(tick, 60s)`. Each tick:
1. `AutopilotService.runDue()` — fire-and-forget (its failures never block publishing).
2. `publishDuePosts()` — guarded by a `running` flag so a slow render can't overlap two publish runs.

`publishDuePosts`: `Post.find({status:'SCHEDULED', scheduledAt:{$lte:now}})` → for each, carousel → `publishCarouselPost`, else `LinkedInService.publishPost`; on error set `status:'FAILED'` + `errorMessage`.

**Why `setInterval` not node-cron:** heavy synchronous renders can briefly block the loop; node-cron would log spurious "missed execution" warnings. A delayed tick is harmless because both paths catch up (due posts use `<= now`; autopilot uses a 0–15 min catch-up window).

### 11.2 Autopilot (`autopilot.service.js`)
```
runDue(): for each enabled config:
   compute local day/hour/minute from tzOffset
   dayMatch = daysOfWeek.includes(day)
   timeMatch = 0 ≤ (nowMins − targetMins) ≤ 15      ← catch-up window
   alreadyRan = (lastRunKey == "YYYY-M-D")           ← once-per-local-day guard
   if all good: CLAIM slot (set lastRunKey first, save) → runOne(cfg)
```
`runOne` → `pickTopic` (a trending topic the user hasn't posted recently; substring-overlap dedup; rotates to longest-ago if all used; generic fallback) → `generateCarousel` or `generateDraft` in the config's format. If `mode=='auto_publish'`, publish immediately; else leave as DRAFT (the **approval queue**, surfaced by `GET /api/agent/autopilot/pending`).

**Why claim-before-generate:** generation can take 10–40s; claiming `lastRunKey` first means the next minute's tick sees `alreadyRan` and won't double-fire.

### 11.3 External cron (`POST /api/agent/cron`)
Secret-header protected. Runs `AgentService.runPipeline` (generate → publish or schedule) for autonomous "post on a schedule" without the UI / browser session.

---

## 12. Credit tracking (`credit.service.js`, `config/pricing.js`)

- One shared Anthropic key → one **singleton** `CreditUsage` ledger visible to all users.
- Anthropic has **no balance API**, so we self-track: every response carries `usage` token counts; `costOfUsage(model, usage)` converts to USD via public per-1M rates (`pricing.js`), including cache-pricing math (write 1.25×, read 0.1×) for when prompt caching is enabled.
- `recordUsage`/`recordLangChain` fold each call into the ledger with atomic `$inc` (race-safe under concurrency). Groq/free models always cost `$0` (model id doesn't start with `claude`).
- `getStatus` → `{startingCreditUsd, totalSpentUsd, remainingUsd, tokens, calls, posts, avgCostPerPost}`. `remainingUsd` is null until a starting credit is set (`POST /api/credit/starting`). `GET /api/credit` exposes the snapshot (auth only, no LinkedIn needed).

---

## 13. API surface (full)

**Auth (`/api/auth`)** — register (secret), login, refresh, logout, `GET /me`, `GET /linkedin/connect`, `GET /linkedin/callback`.

**Credit (`/api/credit`)** — `GET /` (status), `POST /starting` (set prepaid amount). Auth only.

**Agent (`/api/agent`)** — (requireAuth + requireLinkedIn unless noted):
- Public: `POST /cron` (secret), `GET /image/:fileId` (image proxy — `<img>` can't send auth; images are public).
- Auth only: `GET /trending`.
- Generation: `POST /generate`, `POST /manual`, `POST /carousel/generate`, `POST /ai/hooks`, `POST /ai/transform`.
- Reads: `GET /history` (`?status=`), `GET /queue`, `GET /autopilot`, `GET /autopilot/pending`.
- Config: `PUT /autopilot`.
- Per-post actions: `POST /:id/publish`, `/:id/publish-carousel`, `/:id/schedule`, `/:id/schedule-carousel`, `/:id/regenerate-image`, `/:id/upload-image` (multer), `PATCH /:id/reschedule`, `PATCH /:id` (edit), `DELETE /:id/cancel`, `DELETE /:id`.

All responses: `{ success, data?, message? }`. Controller `handleError` maps zod/known errors to status codes.

---

## 14. Frontend (linkf — Next.js 14, App Router)

- **Pages** (`src/app/*`): dashboard (`page.tsx`), `generate`, `carousel`, `calendar`, `queue`, `history`, `autopilot`, `settings`, `prompts` (Prompt Studio). Static-exported into `linkf/out`.
- **Components**: `generate/*` (form, trending, review editor, carousel previews, gradient/mesh pickers, AI text tools), `posts/*` (table, edit/reschedule/confirm dialogs), `layout/*` (app shell, sidebar, topbar, credit badge, LinkedIn status), `ui/*` (shadcn/Radix primitives), `theme/*` (next-themes).
- **Data layer**: `lib/api.ts` — axios instance (`withCredentials:true`) + the 401→refresh→retry interceptor; all backend calls. `hooks/useAuth.tsx` (session context), `hooks/usePosts.ts` (fetch/mutate posts).
- **Styling**: Tailwind + `cn()` (clsx + tailwind-merge). Icons: lucide. Toasts: sonner.

---

## 15. End-to-end example: "Generate an image carousel and publish"

```
1. User on /carousel → fills topic, slideStyle=image, theme, slideCount → submit
2. Frontend lib/api.ts → POST /api/agent/carousel/generate (cookie auth)
3. requireAuth (JWT) → requireLinkedIn (linked?) → controller zod-parses body
4. AgentService.generateCarousel:
   Tavily research → Claude/Groq writes {caption, slides[]} JSON → hashtags
   planCarouselVisuals → per slide: buildCarouselSlideSvg → renderPool.rasterize
     (worker thread, resvg) → uploadImage to Google Drive (cached client + retry)
   Post saved (DRAFT, postFormat=carousel) → credit ledger incremented
5. Response → frontend shows CarouselPreview / LinkedInCarouselPreview (editable)
6. User clicks Publish → POST /api/agent/:id/publish-carousel {caption?, slides?}
7. AgentService.publishCarousel → applyCarouselEdits → publishCarouselPost:
   renderCarouselToPdf (download slide bytes from Drive → renderPool.imageCarouselPdf)
   → LinkedInService.publishDocumentPost:
       refreshAccessToken → init document upload → PUT PDF → POST rest/posts(media=doc URN)
   → Post.status=PUBLISHED, linkedinPostId + linkedinDocumentUrn saved
8. Dashboard reflects the new PUBLISHED post on next fetch
```

**Concurrency note (the failure this doc's session addressed):** two simultaneous carousel generations (different LinkedIn accounts) saturated outbound calls. Drive's per-call OAuth client caused a token-refresh storm; LLM/Drive sockets reset. Fixes: cached Drive client + retries (§8), and transient-network retries on Anthropic/Groq. Next robustness steps are the render concurrency cap and (eventually) the job queue — see `02-OPTIMIZATIONS.md`.

---

## 16. Environment variables (backend)

`PORT`, `MONGODB_URI`, `FRONTEND_URL`, `NODE_ENV`
`ANTHROPIC_API_KEY`, `ANTHROPIC_CREDIT_USD` (seed), `GROQ_API_KEY`, `DEFAULT_AI_PROVIDER`, `CLAUDE_TEXT_MODEL`/`CLAUDE_SVG_MODEL`/`GROQ_*_MODEL` (overrides)
`TAVILY_API_KEY`, `HF_API_TOKEN`
`GOOGLE_DRIVE_CLIENT_ID`/`_SECRET`/`_REFRESH_TOKEN`/`_REDIRECT_URI`/`_FOLDER_ID`
`LINKEDIN_CLIENT_ID`/`_SECRET`/`_REDIRECT_URI`
`JWT_SECRET`, `ENCRYPTION_KEY` (64-hex AES-256), `REGISTER_SECRET`, `CRON_SECRET`

---

*This document reflects the live code (services, models, routes as read). For the planned next features see `01-FEATURES.md`; for scaling/perf work see `02-OPTIMIZATIONS.md`.*
