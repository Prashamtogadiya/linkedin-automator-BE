# LinkedIn Automator — Complete Architecture Deep Dive

> **Purpose:** Everything you need to understand this system at a senior level. Every concept, every trade-off, every edge case. Read this once and you'll never be lost in this codebase again.

---

## Table of Contents

1. [Image Generation — Step by Step](#1-image-generation--step-by-step)
2. [PDF / Carousel Generation — Step by Step](#2-pdf--carousel-generation--step-by-step)
3. [Free Tier vs Claude Tier — Full Comparison](#3-free-tier-vs-claude-tier--full-comparison)
4. [SVG & Gradient System — Template vs AI](#4-svg--gradient-system--template-vs-ai)
5. [File Uploading — Drive & LinkedIn](#5-file-uploading--drive--linkedin)
6. [Error Handling & Retry Systems](#6-error-handling--retry-systems)
7. [Worker Threads — Why, What Changed](#7-worker-threads--why-what-changed)
8. [Redis — What Problem It Solves](#8-redis--what-problem-it-solves)
9. [BullMQ Message Queues — Deep Dive](#9-bullmq-message-queues--deep-dive)
10. [Background Jobs vs Message Queues — When to Use Which](#10-background-jobs-vs-message-queues--when-to-use-which)
11. [Auto-Pilot Topic Management](#11-auto-pilot-topic-management)
12. [Progress Logging System — The Console Countdown](#12-progress-logging-system--the-console-countdown)
13. [Caching Strategy — Full Picture](#13-caching-strategy--full-picture)
14. [Tavily — Role & Why](#14-tavily--role--why)
15. [HuggingFace — Role & Why](#15-huggingface--role--why)
16. [Concurrency for Multiple Users](#16-concurrency-for-multiple-users)
17. [All Edge Cases Handled in This Project](#17-all-edge-cases-handled-in-this-project)

---

## 1. Image Generation — Step by Step

There are **two completely different image paths** depending on the color theme selected. Here's both.

---

### Path A — SVG Infographic (all themes except `cartoon_doodle`)

```
User clicks Generate
        │
        ▼
[Step 1] HTTP POST /api/agent/generate
         Returns 202 { jobId }
         (does NOT wait — job runs in background)
        │
        ▼
[Step 2] Job Queue picks up "generateDraft" job
         AgentService.generateDraft() begins
        │
        ▼
[Step 3] Tavily Search (External API)
         POST https://api.tavily.com/search
         Query: "{topic} {brief} latest technical insights 2026"
         Max results: 5
         WHY: Gives the LLM real, current facts to cite.
              Prevents hallucination. Tavily returns clean
              summarized text (not raw HTML) — fits in LLM context.
        │
        ▼
[Step 4] Text Generation (LLM — varies by tier, see Section 3)
         CLAUDE tier: 3 LLM calls (Writer → Critic → Humanizer)
         FREE tier:   1 LLM call (combined pass)
         Output: final post text
        │
        ▼
[Step 5] AgentService.generatePostImage()
         Called with: (topic, firstParagraph, colorTheme,
                       brandHandle, provider, gradientPreset)
        │
        ├─── If provider = "claude"
        │         ▼
        │    [Step 5a] ONE call to Anthropic API
        │    Model: claude-opus-4-8 (CLAUDE_SVG_MODEL env var)
        │    Endpoint: POST https://api.anthropic.com/v1/messages
        │    System prompt: getSvgInfographicPrompt()
        │    WHY opus-4-8: Most capable model at writing valid,
        │                  complex SVG with real layout decisions.
        │                  Sonnet produces broken SVG more often.
        │    Output: Full <svg>...</svg> string extracted via regex
        │
        └─── If provider = "free"
                  ▼
             [Step 5b] ONE call to Groq
             Model: openai/gpt-oss-120b  (write role)
             Endpoint: POST https://api.groq.com/openai/v1/chat/completions
             Output: JSON content only:
             {
               eyebrow, title, subtitle, keyIdea,
               flow[], cards[], pills[], takeaway, brandHandle
             }
             WHY JSON not SVG: Open models can't reliably write
             valid SVG. JSON → code-rendered SVG = zero overlap,
             pixel-perfect layout every time.
                  ▼
             buildInfographicSvg(content, colorTheme, gradientPreset)
             in infographic.service.js
             Renders SVG in pure code with a vertical cursor (y)
             that advances section by section — physically
             impossible for elements to overlap.
        │
        ▼
[Step 6] safeJsonParse() (free path only)
         Strips <think>...</think> reasoning blocks
         Unwraps ```json code fences
         Tries JSON.parse → fallback jsonrepair()
         If both fail: retries LLM once with stricter prompt
         If still fails: throws → triggers diffusion fallback (Path B)
        │
        ▼
[Step 7] SVG Rasterization (Worker Thread — CPU-bound)
         renderPool.rasterize(svg, 2400, background)
         Runs in Piscina worker thread via render.worker.js
         Uses @resvg/resvg-js (native C++ SVG renderer)
         Width: 2400px (2x of 1200px canvas = retina quality)
         WHY 2x: LinkedIn compresses images. Starting at 2x
                 means after compression it still looks sharp
                 at 1200px display size.
         Output: { buffer: Buffer, ext: 'png', mimeType: 'image/png' }
        │
        ▼
[Step 8] Upload to Google Drive
         googleDriveService.uploadImage(buffer, filename, mimeType)
         Returns: { fileId, publicUrl }
         (Details in Section 5)
        │
        ▼
[Step 9] Save Post to MongoDB
         Post document created with:
         - postText, imageGoogleDriveId, imageUrl
         - topic, provider, colorTheme, gradientPreset
         - linkedinUserId, status: 'draft'
        │
        ▼
[Step 10] Job marked complete
          Frontend polling picks up result
          Post appears in review editor
```

---

### Path B — Diffusion Image (cartoon_doodle theme OR SVG fallback)

```
[Step 1] LLM generates image description text
         System prompt: CARTOON_IMAGE_PROMPT_SYSTEM_PROMPT
         Model: same as text generation model for current tier
         Output: descriptive text prompt for image model

[Step 2] huggingfaceService.generateImage(prompt)
         Primary: POST https://router.huggingface.co/hf-inference/
                        models/black-forest-labs/FLUX.1-schnell
         Parameters:
           inputs: prompt
           num_inference_steps: 4   ← fast (schnell = "fast" in German)
           width: 1200
           height: 627              ← landscape, not portrait
         Auth: Bearer HF_API_TOKEN
         Accept: image/png

[Step 3] 503 handling (model cold start)
         Wait for retry-after header (default 25s) → retry once

[Step 4] Pollinations.ai fallback
         If HF fails OR HF_API_TOKEN not set:
         GET https://image.pollinations.ai/prompt/{encoded}
             ?width=1200&height=627&nologo=true&model=flux
             &seed={Date.now()}
         Free, no API key, runs FLUX internally

[Step 5] Upload to Google Drive (same as Path A Step 8)
```

**Canvas size difference:**
- SVG infographic: 1200×1500 (portrait, tall infographic format)
- Diffusion image: 1200×627 (landscape, LinkedIn banner format)

---

## 2. PDF / Carousel Generation — Step by Step

Carousel has **two style variants**: "Image" (SVG-rendered slides) and "Text" (simple gradient slides). Both end up as a PDF for LinkedIn's document post type.

```
User clicks Generate Carousel
        │
        ▼
[Step 1] POST /api/agent/carousel → 202 { jobId }
        │
        ▼
[Step 2] AgentService.generateCarousel() begins in job queue
        │
        ▼
[Step 3] Tavily Search
         Query: "{topic} {brief} key facts 2026"
         Max results: 4
         WHY 4 not 5: Carousel slides need fewer words per slide,
                      less research needed than a full post.
        │
        ▼
[Step 4] Slide Content Generation (LLM)
         System prompt: strict JSON output instruction
         Output: {
           caption: string,
           slides: [{ title: string, body: string }]
         }
         Slide count: 3–10, max 8 for image style
        │
        ▼
[Step 5] Hashtag generation (separate LLM call, same provider)
        │
        ▼
[Step 6] applyLinkedInFormatting(caption)
         - Bold text: **word** → 𝗯𝗼𝗹𝗱 (Unicode Mathematical Bold)
         - Removes backticks
         - Converts (parens) → ｐａｒｅｎｓ (fullwidth Unicode)
         WHY Unicode bold: LinkedIn doesn't support markdown.
         The only way to get bold in LinkedIn posts is Unicode
         bold mathematical characters.
        │
        ├─── If style = "image"
        │         ▼
        │    [Step 7a] planCarouselVisuals() — ONE LLM call
        │    Prompt: CAROUSEL_VISUAL_DECK_PROMPT
        │    Output: {
        │      eyebrow: string,
        │      slides: [{ icon, bullets[], stat }]
        │    }
        │    WHY one call for whole deck: Ensures visual
        │    consistency across slides — same eyebrow,
        │    same tone, designed as a set not individually.
        │         ▼
        │    [Step 7b] For each slide:
        │    buildCarouselSlideSvg(slideData, opts)
        │    in carouselSlide.service.js
        │    1080×1080 SVG with:
        │    - Left accent bar
        │    - Slide counter + progress segments
        │    - Slide-type layout: cover / content / cta
        │    - Gradient background from selected theme
        │         ▼
        │    [Step 7c] Rasterize each SVG in parallel
        │    Promise.all(svgs.map(svg =>
        │      renderPool.rasterize(svg, 2160)
        │    ))
        │    2160px = 2x of 1080px canvas
        │         ▼
        │    [Step 7d] Upload each PNG to Google Drive
        │    Stores fileId + publicUrl per slide in Post document
        │
        └─── If style = "text"
                  ▼
             [Step 7e] No Drive upload at this stage.
             SVG generated at publish time, not draft time.
        │
        ▼
[Step 8] Post saved to MongoDB as draft
         Job marked complete, frontend shows carousel preview
        │
        ▼
═══════════════════════════════════════════════
         USER REVIEWS AND CLICKS PUBLISH
═══════════════════════════════════════════════
        │
        ▼
[Step 9] AgentService.renderCarouselToPdf(post)
        │
        ├─── If image carousel:
        │    Download each slide PNG from Drive:
        │    googleDriveService.downloadImage(fileId)
        │    WHY authenticated download not public URL:
        │    Public lh3.googleusercontent.com URLs rate-limit
        │    under concurrent load. Authenticated Drive API
        │    is reliable.
        │    → renderPool.imageCarouselPdf(buffers)
        │    → Worker: PDFKit creates 1080×1080 PDF
        │               each PNG as full-bleed page
        │
        └─── If text carousel:
             buildCarouselSlideSvg() for each slide (same code)
             → rasterize all in parallel
             → renderPool.imageCarouselPdf(buffers)
             Fallback: renderPool.textCarouselPdf()
             (PDFKit direct, no SVG — if rasterization fails)
        │
        ▼
[Step 10] LinkedIn Document Upload (3 steps)
          See Section 5 for details.
        │
        ▼
[Step 11] waitForDocumentReady() — polls LinkedIn API
          Up to 12 times × 2500ms = 30 seconds max
          WHY: LinkedIn needs processing time after upload.
          If you POST the carousel before it's AVAILABLE,
          LinkedIn silently publishes a caption-only post
          with no slides attached. This is a LinkedIn bug/quirk.
        │
        ▼
[Step 12] POST the carousel post to LinkedIn
```

---

## 3. Free Tier vs Claude Tier — Full Comparison

| Aspect | Claude Tier | Free Tier |
|---|---|---|
| **Writer model** | `claude-sonnet-4-5` | `openai/gpt-oss-120b` (Groq) |
| **Utility model** (hashtags, trending) | `claude-sonnet-4-5` | `llama-3.3-70b-versatile` (Groq) |
| **SVG model** | `claude-opus-4-8` | `openai/gpt-oss-120b` (Groq) |
| **Write pipeline** | 3 LLM calls: Writer → Critic → Humanizer | 1 combined LLM call |
| **SVG output** | Model writes full freehand SVG | Model writes JSON only; code renders SVG |
| **Rate limit strategy** | Exponential backoff, 4 retries, 5s base delay | Up to 5 retries, honors `retry-after` header, 30s cap |
| **Cost tracking** | Real USD tracked per token per model | Always $0 recorded |
| **Prompt suffix** | None | `FREE_MODEL_DISCIPLINE` suffix added to correct open-model drift |
| **Diffusion fallback** | Full model → HuggingFace → Pollinations | Same cascade |

**Why opus-4-8 for SVG (Claude tier) not sonnet?**
SVG is the hardest output format to generate correctly — it's a programming language with strict XML syntax, coordinate math, and layout rules. Opus is Anthropic's most capable model. Sonnet produces broken SVG (unclosed tags, overlapping elements, invalid coordinates) at a high enough rate that it degrades the product.

**Why gpt-oss-120b (Groq) writes JSON not SVG?**
Open models are not as reliable at writing syntactically valid, visually coherent SVG. JSON is a much simpler structure to validate and repair (using `jsonrepair`). The code renderer then produces perfect SVG every time from that JSON.

**Why 3 passes for Claude tier?**
1. **Writer**: Raw post based on research
2. **Critic**: Evaluates the draft against quality criteria, outputs specific improvement notes
3. **Humanizer**: Rewrites using critic feedback, removes AI-speak, adds personal voice

Result: significantly better post quality. Free tier users get one combined pass that tries to do all three goals in one shot — faster, cheaper (free), but slightly lower ceiling.

**Provider fallback (`llm.js` `resolveProvider()`):**
```
If user requests "claude" but ANTHROPIC_API_KEY missing → use "free"
If user requests "free" but GROQ_API_KEY missing and Claude available → use "claude"
```

---

## 4. SVG & Gradient System — Template vs AI

**Short answer: Hybrid.** Claude writes freehand SVG (AI-generated layout). Free tier uses code-rendered SVG from AI-generated JSON (template-driven).

### Claude Path — Freehand SVG

The model receives a system prompt (`getSvgInfographicPrompt()`) that specifies:
- Canvas: 1200×1500
- Theme colors and gradient stop values
- Design rules (font sizes, spacing, element types allowed)
- Brand handle placement

The model writes whatever `<rect>`, `<text>`, `<circle>`, `<defs>`, `<linearGradient>` elements it wants. Creative but occasionally has overlapping elements.

### Free Path — Code-Rendered SVG

`buildInfographicSvg(content, colorTheme, gradientPreset)` in `infographic.service.js`:

```
content = { eyebrow, title, subtitle, keyIdea, flow[], cards[], pills[], takeaway }

Rendering uses a vertical cursor "y" that starts at top
and advances downward section by section:

y = 120
Draw eyebrow text at y → y += eyebrowHeight + gap
Draw title text at y   → y += titleHeight + gap
Draw subtitle at y     → y += subtitleHeight + gap
... etc.

Physically impossible to overlap because y only moves down.
```

`buildDevPosterSvg()` handles `dev_poster` theme with a richer schema including `structure.parts[].code`, `comparison`, `table`, `takeaways`.

### Text Wrapping on SVG

`wrap(text, maxChars, maxLines)` function:
- Splits text into words
- Accumulates words until line exceeds `maxChars`
- Limits to `maxLines`
- Adds `...` if truncated

Multi-line text uses SVG `<tspan>` elements:
```xml
<text x="100" y="200">
  <tspan x="100" dy="0">First line</tspan>
  <tspan x="100" dy="1.25em">Second line</tspan>
</text>
```

`normalizeFontWeights()` clamps `font-weight: 800/900` → `700`.
**WHY:** resvg has no Arial ExtraBold face. Weights >700 fall back to a serif font, breaking the design. 700 is the heaviest weight resvg renders correctly with Arial.

### Gradient Presets (gradients.js)

7 presets: `indigo`, `sunset`, `ocean`, `emerald`, `rose`, `amber`, `slate`

Each defines:
```js
{
  stops: ['#color1', '#color2', '#color3'],  // 3-stop gradient
  onDark: '#accent',    // for text/elements on dark backgrounds
  onLight: '#accent',   // for text/elements on light backgrounds
}
```

### Special Theme Rendering

**`gradient_mesh` ("Glow Gradient"):**
- Near-black background
- Radial gradients (opaque center → transparent edge) placed at corners
- **No feGaussianBlur** — replaced with radial gradients
- WHY: feGaussianBlur on a 2400px SVG took 700ms+ per render. Radial gradients achieve visually identical result in ~30ms.

**`gradient_geo`:**
- White background + corner shapes (rings, triangles, dots)
- Subtle corner gradient wash overlay

**`gradient_aurora` ("Mesh Gradient"):**
- Cream base
- Large pastel "control disc blobs" (circles with radial gradients)
- Grouped under `feGaussianBlur stdDeviation="100"` to melt/blend them
- White veil overlay to pastelize
- Film grain: `feTurbulence + feColorMatrix` with threshold → sparse speckle pattern (NOT a grey wash — threshold ensures only extreme noise values pass through, giving a fine grain texture)

---

## 5. File Uploading — Drive & LinkedIn

### Google Drive Upload

```
uploadImage(imageBuffer, filename, mimeType)
        │
        ▼
[1] getAuth() — returns cachedAuth OAuth2 client
    Created once, reused forever
    googleapis auto-refreshes access token when expired
    WHY shared: Concurrent carousel renders were each
    triggering token refresh → oauth2.googleapis.com/token
    rate limit errors. One shared client = one token.
        │
        ▼
[2] drive.files.create({
      requestBody: { name: filename, mimeType },
      media: {
        mimeType,
        body: Readable.from(imageBuffer)  // stream, not raw buffer
      }
    })
    Returns: { fileId }
        │
        ▼
[3] drive.permissions.create({
      fileId,
      requestBody: { role: 'reader', type: 'anyone' }
    })
    Makes file publicly readable (no auth required to view)
        │
        ▼
[4] Returns {
      fileId,
      publicUrl: `https://lh3.googleusercontent.com/d/${fileId}`
    }
    lh3.googleusercontent.com = Google's CDN, works in <img> tags
```

**Retry wrapper (`withRetry`):**
```
attempts: 5
backoff: Math.min(500 * 2^i, 8000) + Math.random()*250ms
retries on: ECONNRESET, ETIMEDOUT, HTTP 429, 500, 502, 503, 504
does NOT retry: invalid_grant (permanent auth failure — needs new refresh token)
timeout per call: DRIVE_TIMEOUT_MS = 45,000ms
```

**Drive Download (for publish time):**
```js
downloadImage(fileId)
// Uses authenticated Drive API (alt: 'media')
// NOT the public lh3.googleusercontent.com URL
// WHY: Public URL rate-limits under concurrent load
// Fetches mimeType and bytes in parallel:
Promise.all([
  drive.files.get({ fileId, fields: 'mimeType' }),
  drive.files.get({ fileId, alt: 'media' }, { responseType: 'arraybuffer' })
])
```

---

### LinkedIn Image Upload (2 steps)

```
[1] POST https://api.linkedin.com/rest/images?action=initializeUpload
    Body: { initializeUploadRequest: { owner: "urn:li:person:XXX" } }
    Response: { uploadUrl, image: "urn:li:image:XXX" }

[2] downloadImage(fileId) from Drive (authenticated)

[3] PUT uploadUrl
    Body: raw image bytes
    Content-Type: application/octet-stream

Returns: imageUrn (used in the post body as media.id)
```

---

### LinkedIn Document Upload (3 steps — carousel PDF)

```
[1] POST https://api.linkedin.com/rest/documents?action=initializeUpload
    Response: { uploadUrl, document: "urn:li:document:XXX" }

[2] PUT uploadUrl
    Body: PDF bytes
    validateStatus: () => true  ← axios doesn't throw on 4xx/5xx
    Then: explicit status check
    WHY validateStatus: Avoids axios throwing before we can
    read the error response body for debugging.

[3] waitForDocumentReady(documentUrn, headers)
    Polls: GET https://api.linkedin.com/rest/documents/{urn}
    Up to 12 times × 2500ms = 30 second max wait
    Terminates early if status = "PROCESSING_FAILED"
    Transient GET errors: logged and continued (don't abort)
    WHY polling needed: LinkedIn bug — posting before
    document is AVAILABLE silently drops the carousel,
    publishes only caption text.

[4] POST https://api.linkedin.com/rest/posts
    content.media.id = documentUrn
```

---

### User Image Upload (multer)

```js
normalizeImageForLinkedIn(inputBuffer)
```
- Reads EXIF orientation → bakes rotation → strips all metadata
- Animated GIF: kept if within pixel limits
- Pixel cap: `SAFE_MAX_PIXELS = floor(36_152_320 * 0.9) ≈ 32.5M pixels`
- Max edge: 4000px
- Re-encodes to PNG (if has alpha) or JPEG quality=86 with mozjpeg
- WHY strip metadata: EXIF can contain GPS/personal data. Also prevents orientation surprises on different viewers.

---

## 6. Error Handling & Retry Systems

### Where to Put Retry Systems (General Principle)

Retry at the **lowest level where you have context about what failed** and the operation is **idempotent** (safe to repeat):

| ✅ Good place for retry | ❌ Bad place for retry |
|---|---|
| HTTP calls to external APIs | Database mutations (may duplicate) |
| File uploads (idempotent with same file) | Email sends |
| Token refresh | Payment charges |
| CDN/storage downloads | Any operation with side effects |

---

### Retry Implementation in This Project

#### Groq Rate Limits (`llm.js`)
```
MAX_RETRIES: 5
Strategy:
  1. If response has retry-after header → wait that many seconds
  2. Else exponential: 2^attempt * 2000ms
  3. Cap: 30,000ms per wait
  4. Also retries: ECONNRESET, ETIMEDOUT, ENOTFOUND (network errors)

Special: gpt-oss models get reasoning_effort: 'low'
WHY: Without this, the model spends its entire token budget
on hidden reasoning and returns empty content.

User-facing error after all retries:
"Free AI tier is rate-limited right now (Groq tokens-per-minute).
 Wait ~30s and retry, or switch the engine to Claude."
```

#### Anthropic Rate Limits (`anthropic.js` — `RetryableChatAnthropic`)
```
MAX_RETRIES: 4
BASE_DELAY_MS: 5000ms
Strategy: 5000 * 2^attempt + random(0-2000)ms jitter
Detects: HTTP 429, "Too Many Requests", "overloaded", "rate_limit" in message
Also retries: ECONNRESET, ETIMEDOUT, network errors
```

#### Google Drive (`withRetry` in googleDrive.service.js)
```
attempts: 5
backoff: Math.min(500 * 2^i, 8000) + Math.random()*250ms
isRetryable() checks:
  - Error codes: ECONNRESET, ETIMEDOUT, ENOTFOUND
  - HTTP status: 429, 500, 502, 503, 504
NOT retried: invalid_grant (auth failure — needs human intervention)
```

#### HuggingFace (`huggingface.service.js`)
```
503 (model cold start): wait retry-after header (default 25s) → retry once
Other failures: cascade to Pollinations.ai fallback
```

#### LinkedIn Document Polling (`waitForDocumentReady`)
```
12 attempts × 2500ms = 30s max
PROCESSING_FAILED → terminate with error
Transient GET errors → log and continue
```

---

### Global Error Handlers

**Process level (`server.js`):**
```js
process.on('unhandledRejection', (err) => logger.error(err))
process.on('uncaughtException', (err) => {
  logger.error(err)
  if (process.env.NODE_ENV === 'production') process.exit(1)
  // dev: stays alive for debugging
})
```

**HTTP middleware (`app.js`):**
- 4xx → `logger.warn`
- 5xx → `logger.error`
- Global catch-all error handler → 500 + message in dev only (not in prod, security)
- Health check + image proxy → `logger.debug` (no noise in logs)

**Infographic JSON (`safeJsonParse`):**
```
1. Strip <think>...</think> reasoning blocks
2. Unwrap ```json code fences
3. Extract {...} or [...] substring
4. Try JSON.parse
5. Fallback: jsonrepair()
6. If both fail: return null
   → caller retries LLM once with stricter prompt
   → if still fails: throw → diffusion image fallback triggered
```

---

## 7. Worker Threads — Why, What Changed

### The Problem

`@resvg/resvg-js`'s `.render()` is **synchronous native C++ code**. It cannot yield to the Node.js event loop while running.

On the main thread:
- One 2160px slide rasterization: ~700ms of complete event loop stall
- 8-slide deck: ~5.6 seconds where NO other requests can be processed
- The per-minute scheduler tick cannot fire during this stall

### The Solution: Piscina Worker Pool

```
Main thread                Worker threads (N = CPU cores - 1)
    │                           │
    │  ── rasterize(svg) ──>    │ core 1: rendering slide 1
    │  ── rasterize(svg) ──>    │ core 2: rendering slide 2
    │  ── rasterize(svg) ──>    │ core 3: rendering slide 3
    │                           │
    │  (event loop still free)  │
    │                           │
    │  <── PNG buffer ──────────│
    │  <── PNG buffer ──────────│
    │  <── PNG buffer ──────────│
```

**Config (`renderPool.service.js`):**
```js
maxThreads: Math.max(1, os.cpus().length - 1)
idleTimeout: 30_000ms
```

**Tasks that run in workers:**
- `rasterize`: SVG → PNG via @resvg/resvg-js
- `imagePdf`: PNG buffers → PDF via PDFKit
- `textPdf`: slide JSON → PDF via PDFKit

**Fallback:** `runOrInline()` — if worker pool fails to initialize, runs the same code on the main thread. Never hard-fails.

**Buffer serialization gotcha:**
Piscina uses `structuredClone` to pass data across thread boundaries. Buffers become `Uint8Array`. `render.worker.js` coerces back:
```js
Buffer.isBuffer(b) ? b : Buffer.from(b)
```
**WHY needed:** PDFKit's `doc.image()` requires real Node.js `Buffer` objects, not `Uint8Array`. Without this coercion, PDF generation silently fails.

### What Changed vs "Before"

**Before BullMQ:** `generateDraft` and `generateCarousel` ran **inline in the HTTP handler** — held the HTTP connection open for 10-40 seconds. Problems:
- Client timeouts (30s browser timeout)
- Lost work on server restarts mid-generation
- Express couldn't handle other requests during generation (single-threaded JS + blocking I/O wait)

**Worker threads (Piscina) solve CPU-bound blocking.**
**BullMQ (message queue) solves I/O-bound long-running jobs.**
These are different problems with different solutions, both present in the codebase.

**Old per-slide approach:** Each carousel slide had its own full LLM content generation call. Changed to one `planCarouselVisuals()` call for the whole deck — faster (1 LLM call vs N), more consistent visual theme across slides.

---

## 8. Redis — What Problem It Solves

```
WITHOUT Redis (in-process job queue):

Server Memory
┌─────────────────────────────┐
│  memJobs Map                │
│  { "job_123": { status,     │
│      result, progress } }   │
│                             │
│  User: "Where's my post?"   │
│  → lookup in Map → found    │
└─────────────────────────────┘

Problem 1: Server restart = ALL jobs lost
Problem 2: Two server instances = job on instance A,
           user polls instance B = 404 "job not found"
Problem 3: Memory grows unbounded without cleanup
           (mitigated with pruneMem() but still)
```

```
WITH Redis:

Server Instance A          Server Instance B
       │                          │
       └──────── Redis ───────────┘
                  │
    ┌─────────────────────────┐
    │  BullMQ job store       │
    │  Survives restarts      │
    │  Both instances see     │
    │  same job state         │
    └─────────────────────────┘
```

**What Redis stores:**
- Job queue (pending jobs waiting to be processed)
- Job state (queued/active/completed/failed)
- Job progress (`job.updateProgress({pct, label})`)
- Job result (the completed post data)
- Job history (1 hour, max 500 jobs)

**Redis config:**
```js
new IORedis(process.env.REDIS_URL, {
  maxRetriesPerRequest: null,  // BullMQ requirement
  enableReadyCheck: false,     // avoids startup race on managed providers
})
```

**Memory policy on connect:**
```js
CONFIG SET maxmemory-policy noeviction
```
WHY: Free Redis tiers default to `volatile-lru` (evict least-recently-used keys with TTL). Jobs in the queue have no TTL — they'd get evicted under memory pressure, silently losing queued work. `noeviction` makes Redis return an error instead of evicting, which is detectable.

---

## 9. BullMQ Message Queues — Deep Dive

### Architecture: Dual-Backend Pattern

`jobQueue.service.js` exposes ONE public API regardless of whether Redis is available:

```js
// Same interface, two implementations:
enqueue(type, payload)      → jobId
getJob(id)                  → { id, type, owner, status, progress, result, error }
registerHandler(type, fn)   // fn = async (payload, { onProgress }) => result
```

This means the app works without Redis (development, simple deploys) and with Redis (production, multi-instance).

### BullMQ Backend (REDIS_URL set)

```
POST /api/agent/generate
        │
        ▼
enqueue('generateDraft', { topic, brief, ... })
        │
        ▼
new BullMQ Queue('agent-jobs')
.add('generateDraft', payload)
        │                           BullMQ Worker (separate event loop)
        ▼                                    │
jobId returned to HTTP handler         Picks up job
HTTP responds 202 { jobId }                  │
                                    handlers['generateDraft'](
                                      job.data,
                                      { onProgress: (pct, label) =>
                                          job.updateProgress({pct, label}) }
                                    )
                                             │
                              ┌──────────────┴──────────────┐
                              │                             │
                         Job success                   Job failure
                    job status: completed          job status: failed
                    result stored in Redis         error stored in Redis
```

**Worker config:**
```js
concurrency: Number(process.env.JOB_CONCURRENCY || 3)
// 3 generateDraft/generateCarousel jobs run simultaneously
```

**Cleanup config:**
```js
removeOnComplete: { age: 3600, count: 500 }  // 1 hour or max 500
removeOnFail: { age: 3600 }
```

### In-Process Backend (no REDIS_URL)

```js
enqueue(type, payload) {
  const id = uuid()
  memJobs.set(id, { status: 'queued', ... })
  setImmediate(() => {           // runs AFTER current event loop tick
    handlers[type](payload, { onProgress })
      .then(result => memJobs.set(id, { status: 'completed', result }))
      .catch(err  => memJobs.set(id, { status: 'failed', error }))
  })
  return id
}
```

`setImmediate` WHY: Releases the event loop so the HTTP response goes out before the job starts. Without it, the job would start running synchronously before the 202 response is sent.

`pruneMem()` called after each job: removes entries older than 1 hour AND trims to max 500 total.

### Job Handlers (`jobHandlers.js`, registered at server startup)

```js
registerHandler('generateDraft', async (payload, { onProgress }) => {
  return AgentService.generateDraft({ ...payload, onProgress })
})

registerHandler('generateCarousel', async (payload, { onProgress }) => {
  return AgentService.generateCarousel({ ...payload, onProgress })
})

registerHandler('imageVariants', async (payload, { onProgress }) => {
  return AgentService.generateImageVariants({ ...payload, onProgress })
})
```

### Frontend Polling Pattern

```
POST /api/agent/generate  →  { jobId }
        │
        ▼  (poll every 1 second)
GET /api/agent/jobs/:jobId
→ { status: 'active', progress: { pct: 40, label: 'Writing the post' } }
        │
        ▼  (keep polling)
GET /api/agent/jobs/:jobId
→ { status: 'completed', result: { postId, postText, imageUrl, ... } }
        │
        ▼
Show post in review editor
```

---

## 10. Background Jobs vs Message Queues — When to Use Which

This is one of the most important architectural distinctions to understand.

```
                    ┌─────────────────────────────────────────┐
                    │         YOUR WORK                       │
                    └────────────────┬────────────────────────┘
                                     │
                    ┌────────────────▼────────────────────────┐
                    │  Is it CPU-bound (heavy computation)    │
                    │  that BLOCKS the event loop?            │
                    └────────────────┬────────────────────────┘
                      YES ◄──────────┤──────────► NO
                       │             │             │
                       ▼             │             ▼
              Worker Threads         │    Is it a long I/O task
              (Piscina pool)         │    (API calls, DB writes)
              SVG rasterization      │    that the USER must wait for?
              PDF generation         │
                                     │    YES ◄────┤────► NO
                                     │     │        │      │
                                     │     ▼        │      ▼
                                     │  Message     │   Just async/await
                                     │  Queue       │   in the handler
                                     │  (BullMQ)    │
                                     │  generateDraft
                                     │  generateCarousel
```

| | Worker Threads (Piscina) | Message Queue (BullMQ) |
|---|---|---|
| **Solves** | Event loop blocking from CPU-bound sync code | Client timeout from long async I/O chains |
| **Runs in** | OS threads (real parallelism) | Same Node.js process (or separate worker process) |
| **State persistence** | No (result in memory until returned) | Yes (Redis or in-process Map) |
| **Status polling** | No | Yes (`getJob(id)`) |
| **Progress reporting** | No | Yes (`onProgress` callbacks) |
| **Retry** | No | Yes (BullMQ native) |
| **Use when** | Native C++, heavy math, image processing | Any job > 3-5s that the user must track |
| **In this project** | @resvg/resvg-js, PDFKit | generateDraft, generateCarousel |

**The two are orthogonal and compose:** A BullMQ job (`generateCarousel`) internally dispatches to Piscina workers (`renderPool.rasterize`). The queue manages the workflow. The pool manages CPU concurrency. Neither knows about the other.

**When NOT to use a message queue:**
- Operations < 2 seconds (overhead of queue + polling > benefit)
- Simple GET requests (no mutation)
- Fire-and-forget notifications where user doesn't need to track progress

**When NOT to use worker threads:**
- Pure I/O (network, disk) — async/await is enough, no thread needed
- Simple CPU tasks < 50ms (thread startup overhead > benefit)
- Anything that needs shared in-process state (threads can't share JS heap easily)

---

## 11. Auto-Pilot Topic Management

### How Topics Are Selected

```
AutopilotService.pickTopic()
        │
        ▼
[1] Get current trending topics (5 topics)
    → AgentService.getTrendingTopics()
    → TrendingCache in MongoDB (24h TTL)
    → If cache miss: Tavily search → LLM distills to 5 topics
    │
        ▼
[2] Get last 60 posts for this user (sorted newest first)
    Post.find({ linkedinUserId })
        .sort({ createdAt: -1 })
        .limit(60)
        .select('topic')
    Extract: usedList = posts.map(p => p.topic)
    │
        ▼
[3] isUsed(title):
    - Normalize both strings (lowercase, trim)
    - Exact match → used
    - Both strings > 8 chars AND one contains the other → used
    WHY substring check: "React Performance" and
    "React Performance Optimization" are the same topic.
    │
        ▼
[4] Priority order:
    a) First trending topic NOT in usedList  ← best case
    b) All trending topics used:
       Pick whichever has the HIGHEST index in usedList
       (= used longest ago = oldest usage)
    c) Ultimate fallback:
       'A practical engineering lesson from this week'
```

### Scheduler Logic

**Firing condition check (runs every minute):**
```js
const nowMins = localHour * 60 + localMinute
const targetMins = cfg.hour * 60 + cfg.minute
const diff = nowMins - targetMins

if (diff >= 0 && diff < 15) {
  // Fire if within 15-minute window
  // This is the "catch-up window"
}
```

WHY 15-minute window: Event loop can be briefly stalled (e.g., during a large SVG render). Exact-minute matching would miss the slot. 15 minutes means the job fires even if the tick was late.

**Double-fire prevention:**
```js
const key = `${localYear}-${localMonth}-${localDay}`
if (cfg.lastRunKey === key) return  // already ran today

cfg.lastRunKey = key  // save BEFORE starting job
await runOne(cfg)     // then run
```

WHY save key BEFORE running: If `runOne` throws, the slot is still consumed. Prevents infinite retry loop on broken configs.

---

## 12. Progress Logging System — The Console Countdown

You see something like this in the console during generation:
```
2026-06-30T10:21:04.512Z INFO  [Job] generateDraft started | jobId: abc123
2026-06-30T10:21:04.520Z INFO  [Agent] Researching topic...
2026-06-30T10:21:07.112Z INFO  [Agent] Writing post (Claude)...
2026-06-30T10:21:21.834Z INFO  [Agent] Generating cover image...
2026-06-30T10:21:28.445Z INFO  [Job] generateDraft done | 23.9s
```

This is **two separate systems** working together:

### System 1 — Structured Logger (`utils/logger.js`)

```
server.js startup:
installConsolePatch()
  → patches console.log / console.warn / console.error
  → ALL log calls get:
     - ISO timestamp prefix
     - Level tag: INFO / WARN / ERROR / DEBUG
     - Colorized on TTY (cyan/yellow/red/grey)
     - Plain text or JSON on production (LOG_FORMAT=json)

logger.time(scope, label):
  const start = Date.now()
  return (msg) => logger.info(`${msg} | ${fmtDuration(Date.now()-start)}`)

fmtDuration(ms):
  < 1000ms → "850ms"
  < 60000ms → "18.4s"
  else      → "3m22s"
```

### System 2 — Job Progress (`onProgress` callbacks)

These are the stages you see tracked in the frontend progress bar AND in logs:

**generateDraft:**
```
onProgress(8,  'Researching the topic')      ← after Tavily search
onProgress(40, 'Writing the post')           ← after LLM write calls
onProgress(72, 'Generating cover image')     ← if image requested
onProgress(92, 'Finalizing')                 ← after image, before save
→ job marked complete at 100%
```

**generateCarousel:**
```
onProgress(10, 'Researching the topic')
onProgress(40, 'Writing slide content')
onProgress(70, 'Planning visuals')           ← if image carousel
onProgress(92, 'Rendering slides')
→ complete
```

**generateImageVariants:**
```
onProgress(Math.round((i / jobs.length) * 100), 'Rendering cover X of Y')
// increments per slide as each rasterizes
```

**Why poll every second?**
- "Real-time" feeling for user with minimal server load
- One HTTP request per second = negligible compared to LLM call duration
- BullMQ: `job.updateProgress()` pushes to Redis, polled from there
- In-process: direct mutation of `memJobs` Map, read on next poll

**The 1-second console logging you see** is NOT a timer — it's the frontend's polling triggering `GET /api/agent/jobs/:id` each second, and the HTTP access logger logging each incoming request. You see one line per second because the frontend polls once per second.

---

## 13. Caching Strategy — Full Picture

### Cache Layer 1: MongoDB — Trending Topics (`TrendingCache`)

```
Structure:
  { key: 'singleton', topics: [...], fetchedAt: Date, isFallback: bool }
  One document, upserted.

TTL: 24 hours (TRENDING_TTL_MS)
Shared: ALL users see same trending topics

Hit: return topics from DB
Miss: Tavily search → LLM distill → save to DB → return

Failure handling:
  - If Tavily fails: serve last-known cache (stale is better than nothing)
  - If cache is completely empty: use hardcoded evergreen fallback topics
  - Retry in 1 hour (not 24h) after failure
    WHY 1 hour not 24h: Don't lock out fresh content all day
    because of a momentary Tavily outage.

isFallback flag: tracks whether current topics are real (Tavily)
or evergreen (hardcoded). Used in future analytics.
```

### Cache Layer 2: In-Process — Google Drive Auth (`cachedAuth`)

```js
let cachedAuth = null  // module-level

function getAuth() {
  if (!cachedAuth) {
    cachedAuth = new OAuth2Client(clientId, clientSecret, redirectUri)
    cachedAuth.setCredentials({ refresh_token })
  }
  return cachedAuth  // same object every time
}
```

- Not MongoDB-backed (lost on restart — reconnects automatically)
- googleapis caches the access token internally, only hits token endpoint on expiry
- Prevents concurrent `oauth2.googleapis.com/token` bursts

### Cache Layer 3: Implicit MongoDB — Generated Images

Post documents store `imageGoogleDriveId`. Re-publishing a draft reuses the existing Drive file — no regeneration. This is free image caching.

### Cache Layer 4: HTTP — No Application-Level HTTP Cache

No Redis caching of HTTP responses. No ETags, no Cache-Control on API routes. The app is dynamic (personalized per user) so HTTP caching would return wrong user's data.

The image proxy endpoint (`GET /api/proxy/image?fileId=`) fetches from Drive on every request. LinkedIn's CDN caches the original image via `lh3.googleusercontent.com` on their side.

### What Redis Does NOT Cache

Redis is ONLY the BullMQ job queue. It does NOT cache:
- LLM responses
- User data
- Post content
- Trending topics
- Any application data

### Where You Could Add Caching (Not Yet Implemented)

| What to cache | Where | TTL | Benefit |
|---|---|---|---|
| Tavily search results for same query | Redis/MongoDB | 1 hour | Avoid duplicate searches for same topic |
| LLM responses for draft generation | Redis | 30 min | Dev only — avoid cost during testing |
| LinkedIn profile data | MongoDB | 24 hours | Avoid repeated LinkedIn API calls |

---

## 14. Tavily — Role & Why

**What it is:** A search API purpose-built for LLM pipelines. Returns clean, summarized text results — not raw HTML.

**Why not Google/Bing search?**
- Google/Bing return HTML pages that need scraping, parsing, boilerplate removal
- Tavily returns structured `{ title, url, content }` objects ready for LLM context
- "advanced" search_depth = more comprehensive, goes deeper into pages

**Endpoint:** `POST https://api.tavily.com/search`
```js
{
  query: string,
  search_depth: 'advanced',
  max_results: number
}
// Auth: Authorization: Bearer {TAVILY_API_KEY}
// Timeout: 30 seconds
```

**Three call sites:**

1. **Draft generation** (5 results):
   ```
   Query: "{topic} {brief} latest technical insights 2026"
   Used as: research grounding for the LLM writer
   Why: LLM instructed to use ONLY facts from this research.
        Eliminates hallucinated statistics.
   ```

2. **Carousel generation** (4 results):
   ```
   Query: "{topic} {brief} key facts 2026"
   Used as: slide content grounding
   Fewer results: carousel slides are shorter, need less research
   ```

3. **Trending topics** (6 results):
   ```
   Query: "trending software engineering topics this week:
           new framework releases, AI dev tools, architecture,
           performance, security"
   Used as: raw material that LLM distills into 5 structured topics
   Cached 24 hours: expensive to run per-user
   ```

---

## 15. HuggingFace — Role & Why

**What it is:** ML model hosting platform. Used here for text-to-image generation via their Inference Router.

**Model:** `black-forest-labs/FLUX.1-schnell`
- FLUX.1-schnell = fastest variant of FLUX (schnell = "fast" in German)
- 4 inference steps = very fast (standard diffusion uses 20-50 steps)
- High quality even at 4 steps

**Endpoint:**
```
POST https://router.huggingface.co/hf-inference/models/black-forest-labs/FLUX.1-schnell
Headers: Authorization: Bearer HF_API_TOKEN, Accept: image/png
Body: {
  inputs: "prompt text",
  parameters: {
    num_inference_steps: 4,
    width: 1200,
    height: 627
  }
}
```

**When called:**
- `cartoon_doodle` theme (design decision — diffusion fits cartoon style)
- SVG generation failure fallback (error path)

**503 handling (model cold start):**
HuggingFace free tier models go "cold" when not recently used. 503 = model loading. Response has `retry-after` header (seconds). Wait → retry once.

**Cascade:**
```
HuggingFace (paid, HF_API_TOKEN required)
    │ fails (503 after retry, network error, no token)
    ▼
Pollinations.ai (free, no token needed)
GET https://image.pollinations.ai/prompt/{encoded}
    ?width=1200&height=627&nologo=true&model=flux&seed={Date.now()}
```

Pollinations runs FLUX internally, completely free, no API key. `seed=Date.now()` ensures different images on each request.

---

## 16. Concurrency for Multiple Users

### Current Mechanisms

#### 1. MongoDB — Primary State Store
All user data, posts, jobs isolated by `linkedinUserId`. MongoDB handles concurrent reads/writes with document-level locking. No collision possible between different users' data.

#### 2. Piscina Worker Pool — CPU Concurrency
```
User A: generateCarousel → rasterize slide 1 → worker 1
User B: generateCarousel → rasterize slide 1 → worker 2
User C: generatePost → rasterize image → worker 3
                                         (queued if all workers busy)
```
All users' rasterization jobs run in parallel up to `CPU cores - 1`.

#### 3. BullMQ — I/O Job Concurrency
```js
concurrency: Number(process.env.JOB_CONCURRENCY || 3)
```
3 full generation jobs (draft/carousel) run simultaneously across all users.

#### 4. Google Drive — Shared Auth Client
Single `cachedAuth` instance. googleapis serializes token refreshes internally. No concurrent token refresh storms.

#### 5. Scheduler Guard Flags
```js
let running = false          // prevents overlapping publish runs
let analyticsRunning = false // prevents overlapping analytics sync
```
These are process-level booleans. On single-instance: sufficient. On multi-instance: two instances can both run schedulers simultaneously (minor risk — two instances may publish the same scheduled post twice).

#### 6. Rate Limit Separation — Groq
`write` calls → `gpt-oss-120b` (8k TPM bucket)
`text` calls → `llama-3.3-70b-versatile` (12k TPM bucket)
Separating by function maximizes concurrent-user throughput before hitting rate limits.

### What's NOT Handled (Gap)

**Multi-instance scheduler collision:** If you run 2 backend instances, both instances' schedulers check and fire independently. A scheduled post might publish twice.

**Fix (not yet implemented):**
```js
// Redis-based distributed lock before publish:
const lock = await redis.set(
  `publish-lock:${postId}`,
  '1',
  'EX', 60,    // 60s TTL
  'NX'         // only set if not exists
)
if (!lock) return  // another instance is publishing this
```

**High-concurrency LLM bottleneck:** At high user counts, all users share the same Groq/Anthropic rate limit buckets. No per-user rate limiting exists. Fix: track tokens-used-per-user and queue/throttle.

---

## 17. All Edge Cases Handled in This Project

### LLM / AI Layer

| Edge Case | Where | Handling |
|---|---|---|
| LLM returns malformed JSON | `safeJsonParse()` | Strip think tags → unwrap fences → JSON.parse → jsonrepair → retry with stricter prompt → diffusion fallback |
| LLM rate limited (429) | `llm.js`, `anthropic.js` | Exponential backoff with jitter, up to 4-5 retries |
| LLM "overloaded" error | `RetryableChatAnthropic` | Same retry logic, detects string in error message |
| Groq empty response (gpt-oss thinking) | `llm.js` | `reasoning_effort: 'low'` to prevent budget exhaustion |
| LLM returns `<think>` reasoning blocks | `safeJsonParse()` | Stripped before parsing |
| All LLM retries exhausted | `llm.js` | User-readable error with actionable advice |
| Provider API key missing | `resolveProvider()` | Auto-fallback to available provider |

### Image / SVG Layer

| Edge Case | Where | Handling |
|---|---|---|
| resvg high font-weight fallback | `normalizeFontWeights()` | Clamp 800/900 → 700 before rendering |
| Worker thread fails to init | `runOrInline()` | Falls back to main-thread execution |
| Buffer becomes Uint8Array across thread | `render.worker.js` | `Buffer.isBuffer(b) ? b : Buffer.from(b)` |
| feGaussianBlur too slow on large canvas | gradient_mesh theme | Replaced with radial gradients (20-30x faster) |
| HuggingFace 503 (cold model) | `huggingface.service.js` | Wait `retry-after` header → retry once |
| HuggingFace fails completely | `huggingface.service.js` | Cascade to Pollinations.ai |

### Upload Layer

| Edge Case | Where | Handling |
|---|---|---|
| Drive upload network timeout | `withRetry()` | 5 retries, exponential backoff, 45s timeout per attempt |
| Drive `invalid_grant` (expired refresh token) | `withRetry.isRetryable()` | NOT retried — throws clear error with instructions to regenerate token |
| Drive public URL rate-limits under load | `downloadImage()` | Uses authenticated Drive API instead of public URL |
| LinkedIn document not ready yet | `waitForDocumentReady()` | Polls 12× × 2500ms, fails cleanly on PROCESSING_FAILED |
| LinkedIn PUT response error | `publishDocumentPost()` | `validateStatus: () => true` + explicit status check |
| User uploads EXIF-rotated image | `normalizeImageForLinkedIn()` | Reads EXIF, bakes rotation, strips all metadata |
| User uploads 50MP image | `normalizeImageForLinkedIn()` | Pixel cap at 32.5M, max edge 4000px, re-encodes |
| User uploads animated GIF | `normalizeImageForLinkedIn()` | Kept if within pixel limits |

### Scheduler / Autopilot Layer

| Edge Case | Where | Handling |
|---|---|---|
| Scheduler tick fires late (event loop stall) | `runDue()` | 15-minute catch-up window (not exact-minute matching) |
| Double-fire on same day | `lastRunKey` | Saved BEFORE job starts, checked at start |
| All trending topics already used | `pickTopic()` | Pick oldest-used topic (highest index in usedList) |
| Trending cache completely empty | `getTrendingTopics()` | Hardcoded evergreen fallback topics |
| Tavily fails for trending | `getTrendingTopics()` | Serve stale cache, retry in 1 hour |
| Autopilot job fails | `runDue()` | Fire-and-forget — failure doesn't affect other users |
| Overlapping publish runs | `running` flag | Guard flag prevents concurrent runs |

### Auth / Token Layer

| Edge Case | Where | Handling |
|---|---|---|
| LinkedIn token expired | `Token` model + refresh flow | Token encrypted in DB, refreshed on 401 |
| Concurrent requests triggering token refresh | `cachedAuth` module singleton | googleapis serializes internally |
| JWT missing/invalid | `auth.js` middleware | 401 with clear message |
| Job polled by wrong user | `getJob()` | Checks `job.owner === linkedinUserId` |

### Infrastructure Layer

| Edge Case | Where | Handling |
|---|---|---|
| Redis unavailable | `jobQueue.service.js` | Falls back to in-process Map seamlessly |
| Redis memory pressure (eviction) | On connect | Sets `maxmemory-policy noeviction` |
| Unhandled promise rejection | `server.js` | Global `unhandledRejection` handler |
| Uncaught exception in dev | `server.js` | Log and continue (stay alive for debugging) |
| Uncaught exception in prod | `server.js` | Log and `process.exit(1)` (let PM2 restart) |
| Error message leaking in prod | `app.js` error handler | Message only shown in `NODE_ENV !== production` |

---

## Appendix — Diagram: Full System at a Glance

```
                          FRONTEND (Next.js)
                               │
                     POST /api/agent/generate
                               │
                          ┌────▼────┐
                          │ Express │
                          │ Router  │
                          └────┬────┘
                               │ 202 { jobId }
                          ┌────▼────────────────────────────────┐
                          │           Job Queue                  │
                          │   (BullMQ+Redis OR in-process Map)   │
                          └────┬────────────────────────────────┘
                               │ picks up job
                          ┌────▼──────────────────────────────┐
                          │        AgentService               │
                          │  generateDraft / generateCarousel │
                          └───┬──────────────┬───────────────┘
                              │              │
                    ┌─────────▼─────┐  ┌─────▼──────────┐
                    │  Tavily API   │  │   LLM (Claude  │
                    │  (Research)   │  │   or Groq)     │
                    └─────────┬─────┘  └─────┬──────────┘
                              │              │
                              └──────┬───────┘
                                     │ text + research
                          ┌──────────▼──────────────┐
                          │   Image Generation       │
                          │   (SVG or Diffusion)     │
                          └──────┬──────────────┬───┘
                                 │              │
                    ┌────────────▼───┐   ┌──────▼──────────┐
                    │ Piscina Worker │   │ HuggingFace API │
                    │ Threads        │   │ or Pollinations │
                    │ (Rasterize     │   │ (Diffusion)     │
                    │  SVG → PNG)    │   └─────────────────┘
                    └────────┬───────┘
                             │ PNG buffer
                    ┌────────▼────────┐
                    │  Google Drive   │
                    │  Upload         │
                    └────────┬────────┘
                             │ fileId + publicUrl
                    ┌────────▼────────┐
                    │    MongoDB      │
                    │  Save Post      │
                    └────────┬────────┘
                             │
                    Job marked complete
                             │
              Frontend poll returns result
                             │
                    User reviews post
                             │
                    User clicks Publish
                             │
                    ┌────────▼────────┐
                    │  LinkedIn API   │
                    │  Upload + Post  │
                    └─────────────────┘
```

---

*Generated from full codebase analysis — linkb/src/, linkb/src/services/, linkb/src/workers/, linkb/src/config/, linkb/src/models/, linkf/src/*
