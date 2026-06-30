# Concepts Deep Dive — Every Confusion Cleared

> Companion to `architecture-deep-dive.md`. This file answers the "but WHY and HOW exactly" questions with real code snippets from this codebase.

---

## Table of Contents

1. [What is Piscina? Is it a special thread?](#1-what-is-piscina-is-it-a-special-thread)
2. [What is Rasterization? What does it actually do?](#2-what-is-rasterization-what-does-it-actually-do)
3. [What is renderPool?](#3-what-is-renderpool)
4. [JSON to SVG — How the free path actually renders](#4-json-to-svg--how-the-free-path-actually-renders)
5. [Why can't we just display the SVG string directly?](#5-why-cant-we-just-display-the-svg-string-directly)
6. [What exactly is inside the JSON the model produces?](#6-what-exactly-is-inside-the-json-the-model-produces)
7. [The "y cursor" explained — how code-rendered SVG avoids overlap](#7-the-y-cursor-explained--how-code-rendered-svg-avoids-overlap)
8. [Why does rendering take so long? What exactly is expensive?](#8-why-does-rendering-take-so-long-what-exactly-is-expensive)
9. [What is Polling? Where used? What problem does it solve?](#9-what-is-polling-where-used-what-problem-does-it-solve)
10. [What is Pollinations.ai?](#10-what-is-pollinationsai)
11. [Piscina thread = Worker thread? Aren't they the same?](#11-piscina-thread--worker-thread-arent-they-the-same)
12. [Two users, 16 slides, 8 CPU cores — what actually happens?](#12-two-users-16-slides-8-cpu-cores--what-actually-happens)
13. [What is "inline in HTTP handler"? Aren't HTTP requests independent?](#13-what-is-inline-in-http-handler-arent-http-requests-independent)
14. [Worker Threads vs BullMQ — completely different problems](#14-worker-threads-vs-bullmq--completely-different-problems)
15. [Old per-slide vs new planCarouselVisuals approach](#15-old-per-slide-vs-new-plancarouselvisuals-approach)
16. [Instance A vs Instance B — why not just MongoDB instead of Redis?](#16-instance-a-vs-instance-b--why-not-just-mongodb-instead-of-redis)
17. [Simple deploy vs multi-instance — what do these mean?](#17-simple-deploy-vs-multi-instance--what-do-these-mean)
18. [Job Concurrency — only 3 at a time?](#18-job-concurrency--only-3-at-a-time)
19. [What is removeOnComplete age/count? What happens to old jobs?](#19-what-is-removeoncomplete-agecount-what-happens-to-old-jobs)
20. [What exactly IS a job? What is a "long-running I/O task"?](#20-what-exactly-is-a-job-what-is-a-long-running-io-task)
21. [Why does the frontend poll every second?](#21-why-does-the-frontend-poll-every-second)
22. [Trending topics — cache or MongoDB? How is it managed?](#22-trending-topics--cache-or-mongodb-how-is-it-managed)
23. [One job per user → job uses Piscina inside — how do they compose?](#23-one-job-per-user--job-uses-piscina-inside--how-do-they-compose)
24. [JSON.parse vs jsonrepair — what are these? Built-in?](#24-jsonparse-vs-jsonrepair--what-are-these-built-in)
25. [Why is HuggingFace only a fallback? Why not primary?](#25-why-is-huggingface-only-a-fallback-why-not-primary)
26. [generateDraft and generateCarousel — why not in worker threads?](#26-generatedraft-and-generatecarousel--why-not-in-worker-threads)
27. [What is "diffusion"?](#27-what-is-diffusion)

---

## 1. What is Piscina? Is it a special thread?

**Short answer:** Piscina is a library that manages a **pool of Node.js worker threads**. It is not a special type of thread — it uses the same `worker_threads` that Node.js ships with. Piscina just makes them easier to use.

### What is a worker thread?

Node.js normally runs on a **single thread** — one CPU core, one call stack. This is great for I/O (waiting for network, disk) because while you wait, Node can handle other requests. But it's bad for CPU-heavy work (math, image processing) because that work **blocks** the single thread — nobody else gets served while it's crunching.

Node.js added `worker_threads` to let you run JavaScript (and native C++) on **additional CPU cores in parallel**. Each worker thread has its own V8 JavaScript engine, own memory — they don't share variables (except `SharedArrayBuffer`).

### What does Piscina add?

Without Piscina, you'd manually create workers, pass messages, handle errors, clean up. Piscina wraps all of this into a **pool** pattern:

```js
// From renderPool.service.js (actual code):
const pool = new Piscina({
  filename: path.resolve(__dirname, '../workers/render.worker.js'),
  maxThreads: Math.max(1, (os.cpus().length || 2) - 1),  // e.g. 7 threads on 8-core CPU
  idleTimeout: 30_000,  // kill idle threads after 30s to free memory
});

// To use it — just call pool.run() like a regular function:
const pngBuffer = await pool.run({ task: 'rasterize', svg, width: 2400 });
// ↑ This runs on a worker thread, not the main thread.
// ↑ The main thread CONTINUES handling other requests while this runs.
```

**Piscina = "swimming pool" in Italian.** The analogy: multiple swimmers (worker threads) in one pool, each swimming independently.

### Where does it help in this project?

`@resvg/resvg-js` converts SVG strings to PNG. Its `.render()` method is **synchronous native C++ code**. When it runs, it owns the CPU core completely for its duration — no yielding, no pausing. On the main thread, this would freeze everything for 0.5-1.5 seconds per slide.

```
Without Piscina (main thread):                With Piscina (worker thread):

main thread: [SVG render... 700ms BLOCKED]    main thread: [requests flowing freely]
                                              worker 1:    [SVG render... 700ms]
No other request can be processed.            worker 2:    [SVG render... 700ms]
The scheduler can't fire.                     (both finish in parallel!)
```

---

## 2. What is Rasterization? What does it actually do?

**Rasterization** = converting a **vector description** (SVG) into a **pixel grid** (PNG).

### The core difference

**SVG (vector):** Mathematical descriptions of shapes.
```xml
<circle cx="100" cy="100" r="50" fill="blue"/>
```
This says: "draw a circle centered at (100,100) with radius 50". No pixels yet. Can scale to any size without blurring.

**PNG (raster):** A grid of pixels. Each pixel has an exact RGBA color.
```
pixel[0][0] = (255,255,255,255)   ← white
pixel[0][1] = (255,255,255,255)   ← white
pixel[100][100] = (0,0,255,255)   ← blue (the circle's center)
...
```

**Rasterization** = the process of computing "for every pixel in the output image, what color should it be based on the SVG shapes?"

### How it's done in this project

```js
// From render.worker.js (actual code):
case 'rasterize': {
  const { svg, width, background } = args;
  const opts = { fitTo: { mode: 'width', value: width } };
  if (background) opts.background = background;
  return new Resvg(svg, opts).render().asPng();
  //              ↑ parse SVG        ↑ rasterize    ↑ encode PNG bytes
}
```

`new Resvg(svg, opts)` — parses the SVG XML, builds an internal representation
`.render()` — walks every pixel of the output image and computes its color from the SVG shapes
`.asPng()` — encodes the pixel array as a PNG file (with compression)

For a 2400px wide image at 1500px tall, that's **3.6 million pixels** that need to be computed. That's why it takes time.

---

## 3. What is renderPool?

`renderPool.service.js` is a **thin wrapper** around Piscina. It exists to:

1. Create the Piscina pool once (shared across all requests)
2. Add `normalizeFontWeights()` before every rasterize call
3. Handle the `Buffer` ↔ `Uint8Array` conversion that Piscina causes
4. Provide the `runOrInline` fallback

```js
// From renderPool.service.js (actual code):
async function runOrInline(task, args, inline) {
  try {
    return toBuf(await pool.run({ task, ...args }));
    //                    ↑ send to worker thread
  } catch (err) {
    console.warn(`[RenderPool] Worker '${task}' failed; rendering inline.`);
    return toBuf(await inline());
    //               ↑ fallback: run on main thread
  }
}

function rasterize(svg, width, background) {
  svg = normalizeFontWeights(svg);  // clamp 800/900 → 700 first
  return runOrInline('rasterize', { svg, width, background }, () => {
    // inline fallback (same code, different thread):
    const { Resvg } = require('@resvg/resvg-js');
    const opts = { fitTo: { mode: 'width', value: width } };
    if (background) opts.background = background;
    return new Resvg(svg, opts).render().asPng();
  });
}
```

So in the rest of the codebase, you just call:
```js
const pngBuffer = await renderPool.rasterize(svgString, 2400);
```
And you get a PNG Buffer back. Where it ran (worker or main thread) is invisible to the caller.

**Why `toBuf`?**
Piscina sends data between threads using `structuredClone`. The clone algorithm converts `Buffer` to `Uint8Array` (they're similar but not identical in Node.js). `toBuf` converts it back:
```js
const toBuf = (v) => (Buffer.isBuffer(v) ? v : Buffer.from(v));
```
PDFKit's `doc.image()` needs a real `Buffer`, not a `Uint8Array`. Without this coercion, PDF generation would silently fail or throw.

---

## 4. JSON to SVG — How the free path actually renders

In the free tier, the LLM outputs **JSON describing the content** (not SVG). Then `buildInfographicSvg()` in `infographic.service.js` renders the SVG using JavaScript code.

### What the model gives you (JSON example):

```json
{
  "eyebrow": "SYSTEM DESIGN",
  "title": "Rate Limiting",
  "subtitle": "Protecting your API from abuse and overload",
  "keyIdea": "Rate limiting controls how many requests a client can make in a time window — essential for fair usage and DDoS protection.",
  "flow": [
    { "label": "Client",   "icon": "user",     "edge": "request" },
    { "label": "Limiter",  "icon": "filter",   "edge": "check",  "key": true },
    { "label": "API",      "icon": "server",   "edge": "allow" },
    { "label": "Response", "icon": "check" }
  ],
  "cards": [
    { "title": "Token Bucket",  "icon": "bolt",     "desc": "Fixed capacity bucket refills at a constant rate. Allows short bursts." },
    { "title": "Sliding Window","icon": "clock",    "desc": "Counts requests in a rolling time window. No burst spikes." },
    { "title": "Fixed Window",  "icon": "layers",   "desc": "Resets counter at fixed intervals. Simple but allows edge bursts." },
    { "title": "Leaky Bucket",  "icon": "filter",   "desc": "Queue drains at constant rate. Smoothest output, no bursts allowed." }
  ],
  "pills": ["#RateLimiting", "#SystemDesign", "#API", "#Backend"],
  "takeaway": "Always implement rate limiting at the gateway layer, not the service layer, for maximum coverage.",
  "brandHandle": "@yourhandle"
}
```

This is pure data. No visual instructions. The code decides where everything goes.

### How the code turns this into SVG

`buildInfographicSvg(content, themeKey, gradientPreset)` builds an array of SVG strings and joins them:

```js
const out = [];  // array of SVG element strings

// Step 1: Add <defs> (gradients, filters, fonts)
out.push(`<defs>...</defs>`);

// Step 2: Add background
out.push(`<rect width="1200" height="1500" fill="url(#bg)"/>`);

// Step 3: Start rendering from top
let y = PAD + 36;  // y = 100 (starting y position)

// Eyebrow text
out.push(`<text x="64" y="${y}" font-size="22" ...>${content.eyebrow}</text>`);
y += 26;  // move y DOWN by 26px

// Title
out.push(`<text x="64" y="${y + 58}" font-size="72" ...>${titleLines}</text>`);
y += 58 + (titleLines.length - 1) * 75 + 26;  // move y DOWN

// Key idea band
const bandH = 36 + lines.length * 32 + 14;
out.push(`<rect x="64" y="${y}" width="1072" height="${bandH}" .../>`);
out.push(`<text x="94" y="${y + 56}" ...>${content.keyIdea}</text>`);
y += bandH + 30;  // move y DOWN

// Flow diagram boxes
// ... (each flow step drawn at y, then y advances)
y += boxH + 30;

// Cards grid
// ... (cards drawn at y)
y += rows * cardH + 28;

// Footer takeaway
// Always at bottom: H - PAD - footerH
const fy = H - 64 - 96 + 6;
out.push(`<rect x="64" y="${fy}" .../>`);

return `<svg ...>${out.join('')}</svg>`;
```

The result is one big SVG string built from concatenated parts.

---

## 5. Why can't we just display the SVG string directly?

You actually CAN display SVG directly in a browser — SVG is a valid image format for `<img>` tags and inline HTML. So why do we rasterize it to PNG?

**Three reasons:**

### Reason 1: LinkedIn doesn't accept SVG

LinkedIn's image upload API only accepts JPEG/PNG. It rejects SVG. So for posting to LinkedIn, we MUST convert to PNG.

### Reason 2: Consistency across viewers

SVG rendering varies by browser. The same SVG looks slightly different in Chrome vs Firefox vs Safari — different font rendering, different blur filters, different anti-aliasing. By rasterizing to PNG ourselves (with resvg), every user sees **exactly the same image** regardless of their browser or device.

### Reason 3: Font availability

The SVG uses `font-family="Arial, Helvetica, sans-serif"`. If the user's browser doesn't have Arial (e.g., some Linux systems), the browser falls back to whatever system font is available — changing the entire layout. `resvg` bundles font rendering and always uses the same fonts.

### Why it takes time

When you rasterize a 2400×1500 PNG:
- That's 2400 × 1500 = **3,600,000 pixels** to compute
- For each pixel, resvg must check which SVG shapes cover it, compute colors, blend layers, apply filters (blur, shadow, gradient)
- The gradient_aurora theme with `feGaussianBlur stdDeviation="100"` applies a blur across the **entire 2400px canvas** — that's tens of millions of arithmetic operations just for the blur
- This is why the mesh gradient was changed from `feGaussianBlur` to radial gradients — same visual result, 20-30x faster to rasterize

---

## 6. What exactly is inside the JSON the model produces?

Here's the actual JSON schema for a regular infographic (non-dev_poster):

```json
{
  "eyebrow": "Short category label (e.g., 'SYSTEM DESIGN', 'REACT', 'DEVOPS')",
  "title": "Main headline — short, punchy (max ~18 chars for 2 lines)",
  "subtitle": "Supporting sentence beneath the title",
  "keyIdea": "The single most important insight — goes in a highlighted band",

  "flow": [
    {
      "label": "Step name",
      "icon": "user|server|database|cloud|clock|lock|bolt|gear|queue|graph|check|shield|filter|layers|network|api|scale|alert|rocket",
      "edge": "Optional label on the arrow between this and next step",
      "key": true
    }
  ],

  "cards": [
    {
      "title": "Card heading",
      "icon": "same icon list",
      "desc": "2-3 sentence description"
    }
  ],

  "pills": ["#hashtag1", "#hashtag2", "#hashtag3"],

  "takeaway": "One-line footer callout — the actionable conclusion",
  "brandHandle": "@yourhandle"
}
```

For `dev_poster` theme, the schema is richer:

```json
{
  "eyebrow": "Category",
  "title": "Topic",
  "subtitle": "One line",
  "badgeIcon": "icon name for the header badge",

  "intro": {
    "heading": "Overview",
    "body": "Multi-sentence introduction paragraph"
  },

  "structure": {
    "heading": "Structure",
    "parts": [
      {
        "name": "Part name",
        "code": "const example = () => {\n  return 'code here'\n}",
        "desc": "What this part does"
      }
    ]
  },

  "comparison": {
    "heading": "Comparison",
    "left": {
      "title": "Option A",
      "desc": "What it is",
      "pros": ["advantage 1", "advantage 2"],
      "cons": ["drawback 1"],
      "best": "When to use this"
    },
    "right": {
      "title": "Option B",
      "desc": "What it is",
      "pros": ["advantage 1"],
      "cons": ["drawback 1", "drawback 2"],
      "best": "When to use this"
    }
  },

  "flow": {
    "heading": "How it works",
    "steps": [
      { "label": "Step 1", "icon": "rocket" },
      { "label": "Step 2", "icon": "server" }
    ]
  },

  "table": {
    "heading": "At a glance",
    "columns": ["Feature", "Option A", "Option B"],
    "rows": [
      ["Speed", "Fast", "Medium"],
      ["Memory", "Low", "High"]
    ]
  },

  "takeaways": [
    "Key point 1",
    "Key point 2",
    "Key point 3"
  ],

  "takeaway": "Footer callout sentence",
  "brandHandle": "@handle"
}
```

---

## 7. The "y cursor" explained — how code-rendered SVG avoids overlap

This is the key insight of the free path. In SVG, position is **absolute** — you place elements at exact x,y coordinates. If two elements have overlapping coordinates, they overlap visually.

The AI model (Claude) is smart enough to calculate positions correctly. Open models (Groq/gpt-oss) sometimes produce overlapping SVG because coordinate math is hard.

The solution: **use a single `y` variable that only ever increases.**

```js
// From infographic.service.js (simplified to show the y cursor clearly):

function buildInfographicSvg(content, themeKey) {
  const W = 1200, H = 1500, PAD = 64;
  const out = [];    // SVG elements collect here
  let y = PAD + 36; // y = 100 — starts near top

  // ── EYEBROW ────────────────────────────────────────────────
  out.push(`<text x="${PAD}" y="${y}" font-size="22">${content.eyebrow}</text>`);
  y += 26;           // y = 126 now (moved down 26px)

  // ── TITLE ─────────────────────────────────────────────────
  const titleLines = wrap(content.title, 18, 2);  // ["Rate", "Limiting"]
  out.push(`<text x="${PAD}" y="${y + 58}" font-size="72">${titleLines[0]}</text>`);
  // titleLines.length=2 → y advances by 58 + 75 + 26 = 159
  y += 58 + (titleLines.length - 1) * 75 + 26;   // y = 285

  // ── SUBTITLE ──────────────────────────────────────────────
  const subLines = wrap(content.subtitle, 62, 2);
  out.push(`<text x="${PAD}" y="${y + 22}" font-size="26">${subLines[0]}</text>`);
  y += 22 + (subLines.length - 1) * 34 + 30;     // y = ~360

  // ── KEY IDEA BAND ──────────────────────────────────────────
  const lines = wrap(content.keyIdea, 58, 2);
  const bandH = 36 + lines.length * 32 + 14;     // e.g. 114px tall
  out.push(`<rect x="${PAD}" y="${y}" width="1072" height="${bandH}" .../>`);
  out.push(`<text x="${PAD+30}" y="${y + 56}" font-size="24">${lines[0]}</text>`);
  y += bandH + 30;   // y = ~500. RECT and TEXT are at y to y+114.
                     // Next section starts at y=500 — physically BELOW the band.

  // ── FLOW DIAGRAM ───────────────────────────────────────────
  const boxH = 132;
  // All flow boxes drawn at current y
  content.flow.forEach((f, i) => {
    const bx = PAD + i * (boxW + arrowGap);
    out.push(`<rect x="${bx}" y="${y}" width="${boxW}" height="${boxH}" .../>`);
    out.push(`<text x="${bx + boxW/2}" y="${y + 100}" ...>${f.label}</text>`);
  });
  y += boxH + 30;    // y = ~660. Flow section is y to y+132.

  // ── CARDS GRID ──────────────────────────────────────────────
  // Cards drawn at current y
  content.cards.forEach((cd, i) => {
    const cx = PAD + (i % 2) * (cardW + colGap);
    const cy = y + Math.floor(i / 2) * (cardH + rowGap);
    out.push(`<rect x="${cx}" y="${cy}" .../>`)
  });
  y += rows * cardH + 28;  // y advances past all card rows

  // ── PILLS ───────────────────────────────────────────────────
  // pills go at current y or capped near footer

  // ── FOOTER ──────────────────────────────────────────────────
  // Footer is ALWAYS placed at a fixed position from bottom:
  const fy = H - PAD - footerH + 6;  // = 1500 - 64 - 96 + 6 = 1346
  out.push(`<rect x="${PAD}" y="${fy}" .../>`);

  return `<svg width="1200" height="1500">${out.join('')}</svg>`;
}
```

**The key rule:** Every section adds to `y` by exactly how much space it consumed. The next section starts at that new `y`. Since `y` only goes up, sections can NEVER overlap.

The footer is a special case — it's anchored to the **bottom of the canvas** with a fixed formula, not tracked by `y`. This guarantees it's always visible at the bottom.

### `wrap()` function — text wrapping

```js
// From infographic.service.js (actual code):
function wrap(text, maxChars, maxLines = 2) {
  const words = String(text ?? '').trim().split(/\s+/).filter(Boolean);
  const all = [];
  let line = '';
  for (const w of words) {
    const cand = line ? line + ' ' + w : w;
    if (cand.length <= maxChars) line = cand;
    else { if (line) all.push(line); line = w; }
  }
  if (line) all.push(line);
  if (all.length <= maxLines) return all;
  const kept = all.slice(0, maxLines);
  let last = kept[maxLines - 1];
  if (last.length > maxChars - 1) last = last.slice(0, maxChars - 1);
  kept[maxLines - 1] = last.replace(/\s*\S*$/, '') + '…';
  return kept;
}

wrap("Rate Limiting Patterns for APIs", 18, 2)
// → ["Rate Limiting", "Patterns for APIs"]  (2 lines, each ≤18 chars)

wrap("A very long sentence that definitely exceeds the character limit per line", 18, 2)
// → ["A very long", "sentence that…"]  (truncated with ellipsis)
```

Multi-line text in SVG uses `<tspan>` with `dy` (delta-y, relative vertical offset):
```js
// tspans() helper in infographic.service.js:
const tspans = (lines, x, dy = '1.25em') =>
  lines.map((l, i) => 
    `<tspan x="${x}"${i ? ` dy="${dy}"` : ''}>${esc(l)}</tspan>`
  ).join('');

// Result for 2 lines:
// <tspan x="64">Rate Limiting</tspan>
// <tspan x="64" dy="1.25em">Patterns for APIs</tspan>
//                ↑ "move down 1.25× the font size from previous line"
```

---

## 8. Why does rendering take so long? What exactly is expensive?

When `@resvg/resvg-js` renders an SVG, it must compute every pixel. Here's what makes some renders slower than others:

| SVG Feature | Why it's expensive |
|---|---|
| **feGaussianBlur** | Blur = convolution filter. For stdDeviation=100 on a 2400px image, the kernel is huge. Each pixel needs data from hundreds of surrounding pixels. O(width × height × kernelSize²) operations |
| **Large canvas** | 2400×1500 = 3.6M pixels. 2160×1080 = 2.3M pixels. Linear cost. |
| **Many shapes** | Each shape is tested against every pixel it might cover (bounding box intersection test) |
| **Gradient fills** | Each pixel in a gradient-filled shape needs interpolation math |
| **feDropShadow** | Is actually a blur internally |
| **feTurbulence + feDisplacementMap** (sketch_notes) | Very expensive — generates random noise texture per-pixel, then warps the image |

### The gradient_mesh optimization

**Before (what was doing):**
```xml
<!-- SLOW: feGaussianBlur on large circles -->
<circle cx="100" cy="100" r="600" fill="#a855f7"/>
<filter id="blur"><feGaussianBlur stdDeviation="200"/></filter>
<use href="#circle" filter="url(#blur)"/>
<!-- This blur has to process a 1200+ pixel kernel on 3.6M pixels = ~6 billion operations -->
```

**After (what we do now):**
```xml
<!-- FAST: radial gradient that goes from opaque center → transparent edge -->
<radialGradient id="gb0" cx="50%" cy="50%" r="50%">
  <stop offset="0"    stop-color="#a855f7" stop-opacity="0.92"/>
  <stop offset="0.42" stop-color="#a855f7" stop-opacity="0.4"/>
  <stop offset="0.72" stop-color="#a855f7" stop-opacity="0.12"/>
  <stop offset="1"    stop-color="#a855f7" stop-opacity="0"/>
</radialGradient>
<circle cx="144" cy="105" r="620" fill="url(#gb0)" opacity="0.62"/>
<!-- Gradient: simple interpolation per-pixel. ~20-30x cheaper. Same visual result. -->
```

From the actual code:
```js
// gradientDefs in infographic.service.js:
const soft = (id, c) =>
  `<radialGradient id="${id}" cx="50%" cy="50%" r="50%">
    <stop offset="0" stop-color="${c}" stop-opacity="0.92"/>
    <stop offset="0.42" stop-color="${c}" stop-opacity="0.4"/>
    <stop offset="0.72" stop-color="${c}" stop-opacity="0.12"/>
    <stop offset="1" stop-color="${c}" stop-opacity="0"/>
  </radialGradient>`;
```

### Typical render times (approximate)

| Theme | Canvas | Approx. time |
|---|---|---|
| dark_tech, editorial (no filters) | 2400×1500 | 200-350ms |
| sketch_notes (feTurbulence + displacement) | 2400×1500 | 400-600ms |
| gradient_aurora (feGaussianBlur stdDev=100) | 2400×1500 | 600-900ms |
| gradient_mesh (radial gradients, no blur) | 2400×1500 | 200-350ms |
| Carousel slide (2160×2160) | per slide | 300-700ms |
| 8-slide carousel total (parallel) | | 600-900ms (all run at once on N workers) |

---

## 9. What is Polling? Where used? What problem does it solve?

**Polling** = repeatedly asking "is it done yet?" on a fixed interval.

### The problem it solves

When you generate a post, it takes 10-40 seconds. You have two options:

**Option A (No polling — old way):**
```
Client                          Server
  │── POST /generate ──────────►│
  │                             │ ...AI writes post... (20 seconds)
  │                             │ ...generates image...
  │                             │ ...uploads to Drive...
  │◄── 200 {post data} ─────────│ (20 seconds later)

PROBLEM:
- Browser has a ~30-60s timeout on HTTP requests
- If the server crashes mid-generation, client gets nothing
- User sees a spinner with no feedback
- Can't show progress ("40% - Writing the post...")
```

**Option B (With polling — current way):**
```
Client                          Server
  │── POST /generate ──────────►│
  │◄── 202 { jobId: "abc" } ────│  (immediate, < 1ms)
  │                             │
  │── GET /jobs/abc ───────────►│ "status: queued, progress: 0%"
  │── GET /jobs/abc ───────────►│ "status: active, progress: 8%, label: Researching"
  │── GET /jobs/abc ───────────►│ "status: active, progress: 40%, label: Writing"
  │── GET /jobs/abc ───────────►│ "status: active, progress: 72%, label: Generating image"
  │── GET /jobs/abc ───────────►│ "status: completed, result: { postId, postText, ... }"
  │  STOP POLLING

BENEFIT:
- HTTP connection closes immediately (202)
- No timeout risk
- Progress bar updates ("Writing the post... 40%")
- If server crashes: job can be retried (with Redis backend)
- User can close tab and come back — job continues server-side
```

### Where in this codebase

**Server side — enqueue:**
```js
// agent.controller.js:
const jobId = await enqueue('generateDraft', { topic, brief, provider, ... });
res.status(202).json({ jobId });  // respond immediately
```

**Server side — poll endpoint:**
```js
// agent.controller.js:
const job = await getJob(req.params.id);
if (!job) return res.status(404).json({ error: 'Not found' });
if (job.owner !== req.user.linkedinUserId) return res.status(403).json({ error: 'Forbidden' });
res.json(job);
```

**Client side (frontend):**
```js
// Simplified — frontend polls every 1 second:
let jobId = await startGenerate(params);          // POST /generate
let job;
do {
  await sleep(1000);
  job = await fetch(`/api/agent/jobs/${jobId}`);  // GET /jobs/:id
  updateProgressBar(job.progress, job.progressLabel);
} while (job.status === 'queued' || job.status === 'active');

if (job.status === 'completed') showPost(job.result);
else showError(job.error);
```

---

## 10. What is Pollinations.ai?

Pollinations.ai is a **free public AI image generation service**. No sign-up, no API key, no cost. You just make a GET request to a URL with your prompt encoded in it.

```js
// From huggingface.service.js (actual code):
const url = `${POLLINATIONS_URL}/${encodeURIComponent(prompt)}
             ?width=1200&height=627&nologo=true&model=flux&seed=${Date.now()}`;

const response = await axios.get(url, {
  responseType: 'arraybuffer',
  timeout: 120000,
});
```

Internally it runs the same FLUX model as HuggingFace. It's used as a **fallback** when:
- `HF_API_TOKEN` is not set in `.env`
- HuggingFace throws an error after retry

The `seed=Date.now()` ensures a different image each time (otherwise with the same prompt you'd get the same image repeatedly).

**Limitation:** It's free, so it's slower and has no SLA. HuggingFace with a paid token is more reliable. That's why HF is primary and Pollinations is fallback.

---

## 11. Piscina thread = Worker thread? Aren't they the same?

**Yes, they ARE the same thing.** Piscina threads ARE worker threads. The terms are interchangeable in this codebase.

```
"Worker thread"  = Node.js built-in API (worker_threads module)
"Piscina thread" = Worker thread managed by the Piscina library
```

Piscina doesn't create a new TYPE of thread. It creates standard Node.js worker threads and manages them for you (pool sizing, queuing, lifecycle).

When you see "Piscina worker" or "worker thread" — same thing.

---

## 12. Two users, 16 slides, 8 CPU cores — what actually happens?

This is the most important question for understanding concurrency. Let's trace exactly what happens.

### Setup

```
CPU: 8 cores
Piscina pool: maxThreads = Math.max(1, 8-1) = 7 worker threads
```

### Scenario: User A generates 8-slide carousel AND User B generates 8-slide carousel at the same time

```
Time →

[t=0]   User A's job starts. User B's job starts.
        Both call: Promise.all(svgs.map(svg => renderPool.rasterize(svg, 2160)))

[t=0]   8 rasterize tasks queued for User A
        8 rasterize tasks queued for User B
        Total: 16 tasks in Piscina's internal queue

[t=0]   Piscina dispatches tasks to its 7 worker threads:
        Worker 1: User A slide 1
        Worker 2: User A slide 2
        Worker 3: User A slide 3
        Worker 4: User A slide 4
        Worker 5: User A slide 5
        Worker 6: User A slide 6
        Worker 7: User A slide 7
        Remaining 9 tasks: QUEUED (waiting for a free worker)

[t=500ms] Worker 1 finishes User A slide 1 → PNG done
          Worker 1 immediately picks up: User A slide 8
        Worker 2 finishes User A slide 2
          Worker 2 picks up: User B slide 1
        ... (workers pick up next queued task as they free up)

[t=~1000ms] All 7 workers finish their first tasks
            All remaining tasks run in next batch

[t=~2000ms] All 16 slides done
```

**Key point:** The 9 tasks that couldn't immediately run are NOT dropped — they **queue inside Piscina** and run as workers free up. Piscina has an internal queue.

### What about the main thread?

```
Main thread (the Node.js event loop):
[t=0]    dispatch 16 rasterize() calls to Piscina → all return Promises
[t=0]    main thread is NOW FREE — handling other HTTP requests
[t=2000] all 16 Promises resolve → main thread notified → saves PNGs to Drive
```

The main thread is free the entire time. It dispatched work to threads and moved on.

### What if ALL 7 workers are busy and a NEW request comes in?

```
[t=500ms] User C also starts a generate request
          User C's SVG task is added to Piscina's queue
          A worker finishes something → picks up User C's task
```

It queues. No request is dropped. Just takes slightly longer if the pool is saturated.

### What if the main thread itself needs to run something heavy?

The main thread (`runOrInline` fallback) only runs heavy work if Piscina FAILS to initialize (e.g., native addon can't load on some platforms). In normal operation, the main thread NEVER does heavy computation.

---

## 13. What is "inline in HTTP handler"? Aren't HTTP requests independent?

You're right that each HTTP request is independent in terms of data — they don't share variables. But Node.js has ONE thread for all of them.

### How Node.js handles multiple requests

```
Simplified Node.js event loop:

while (true) {
  // Check: any I/O finished? (network response, disk read, DB query)
  // If yes: run the callback for that I/O
  // Then: check next thing
  // Repeat forever
}
```

All request handlers run on this one thread, one at a time, but they YIELD when they hit `await` (I/O). So 1000 requests CAN run "concurrently" — but not truly in parallel. They interleave:

```
Request A: await db.find()   → YIELD (waiting for DB)
Request B: start processing  → runs while A waits
Request B: await llm.call()  → YIELD
Request A: DB responds       → A continues
```

This works perfectly for I/O-bound work because you're waiting most of the time.

### The problem with synchronous CPU work

```js
// WRONG — old way: "inline in HTTP handler"
app.post('/generate', async (req, res) => {
  const text = await callLLM(topic);          // async I/O — fine, yields
  const svg = buildInfographicSvg(content);   // SYNCHRONOUS — builds SVG string, fast
  const png = new Resvg(svg).render().asPng();// SYNCHRONOUS CPU — 700ms BLOCKED
  //                                            ↑ Node.js is STUCK HERE for 700ms
  //                                            ↑ NO other request can run
  //                                            ↑ Not because of data sharing
  //                                            ↑ Because of ONE THREAD
  res.json({ image: png });
});
```

During those 700ms of `.render()`:
- User A's request from 1ms ago? Still waiting
- The scheduler wanting to fire autopilot? Can't
- The health check endpoint? Can't respond
- Any other request? Frozen

This is "blocking the event loop." The HTTP connections are independent in terms of DATA but share the single execution thread.

### Solution: offload to worker thread

```js
// CORRECT — current way:
app.post('/generate', async (req, res) => {
  // ... LLM calls (async, fine) ...
  const png = await renderPool.rasterize(svg, 2400);
  //            ↑ sends work to worker thread
  //            ↑ main thread YIELDS here (await)
  //            ↑ other requests run while worker thread rasterizes
  res.json({ image: png });
});
```

But even this has a problem: the LLM calls still take 10-40 seconds total. Even though they yield at `await`, holding a connection open for 40 seconds is risky (browser timeouts, server restarts lose the work). That's why we moved the WHOLE generation to a job queue.

---

## 14. Worker Threads vs BullMQ — completely different problems

This is the most commonly confused concept. Read this carefully.

```
QUESTION: "Is the work slow because of CPU or I/O?"

CPU-bound: Heavy computation that RUNS on your CPU.
           Doesn't wait for anything external.
           Can't yield. Blocks the thread until done.
           Example: rasterizing an SVG, encoding a video, running ML inference locally

I/O-bound: Work that WAITS for external systems.
           Doesn't use your CPU while waiting.
           CAN yield with await.
           Example: waiting for OpenAI API, waiting for MongoDB, waiting for HuggingFace
```

### Worker Threads solve CPU-bound blocking

```
Problem: resvg's .render() uses 700ms of pure CPU computation.
         On main thread: 700ms where nothing else runs.

Solution: Run it on a different CPU core.
          Main thread sends SVG to worker thread → continues handling requests.
          Worker thread runs .render() on a dedicated core.
          When done, sends PNG back to main thread via message.

Who: Piscina manages this.
When to use: Any synchronous CPU-heavy operation.
```

### BullMQ/job queue solves long I/O chain

```
Problem: generateDraft takes 20 seconds total.
         It's NOT one CPU-heavy operation.
         It's a CHAIN of I/O operations:

         [Tavily search - 2s] → [LLM call - 8s] → [LLM call - 5s] → 
         [LLM call - 4s] → [rasterize - 0.7s] → [Drive upload - 1.5s] → 
         [MongoDB save - 0.1s]

         Each step yields (await). Main thread is free during each step.
         BUT: holding an HTTP connection open for 20 seconds total is risky.
              Client browser may timeout. Server restart loses the work.

Solution: Detach the work from the HTTP connection entirely.
          POST /generate → 202 { jobId }  (close connection immediately)
          Job runs in the background (still on main thread event loop, but without a connection)
          Client polls GET /jobs/:id until done.

Who: BullMQ or in-process Map.
When to use: Any multi-step async operation > 5 seconds that the user cares about.
```

### They compose — one uses the other

```
generateDraft (job in BullMQ):          generateCarousel (job in BullMQ):
  await tavilySearch()                    await tavilySearch()
  await callLLM()  // writer              await callLLM()  // slides
  await callLLM()  // critic              await callLLM()  // visuals plan
  await callLLM()  // humanizer           
  const svg = buildSvg(json)
  const png = await renderPool.rasterize(svg)  ← Piscina worker thread
  //                                              ↑ CPU-bound work offloaded
  await driveUpload(png)
  await Post.create({...})
```

The job queue handles the I/O chain lifecycle. Inside the job, Piscina handles the CPU-heavy rasterize step. Neither knows about the other.

---

## 15. Old per-slide vs new planCarouselVisuals approach

**Old approach (N LLM calls):**
```
Slide 1 → LLM call → content → rasterize
Slide 2 → LLM call → content → rasterize
Slide 3 → LLM call → content → rasterize
...
Slide 8 → LLM call → content → rasterize

Problems:
- 8 LLM calls at ~3s each = 24+ seconds just for planning
- Each slide had its own tone, no visual consistency
- Cost: 8 × input/output tokens
```

**New approach (1 LLM call):**
```
planCarouselVisuals() → ONE LLM call → {
  eyebrow: "SYSTEM DESIGN",  // same across all slides
  slides: [
    { icon: "server", bullets: ["point 1", "point 2"], stat: "99.9%" },
    { icon: "database", bullets: ["point 1", "point 2"], stat: "2ms" },
    ...
  ]
}

Then: ALL slides rasterized from this single plan
Promise.all(svgs.map(svg => renderPool.rasterize(svg, 2160)))
         ↑ all 8 render in PARALLEL on worker threads

Benefits:
- 1 LLM call instead of 8 → ~8x faster
- Same eyebrow, same design language across slides → visual consistency
- Parallel rasterization → wall-clock time ≈ slowest slide, not sum of all
```

---

## 16. Instance A vs Instance B — why not just MongoDB instead of Redis?

### The multi-instance problem

When you run two backend processes (e.g., PM2 cluster mode, or two Render/Railway instances):

```
Instance A (process 1)          Instance B (process 2)
memJobs Map:                    memJobs Map:
{ "job_abc": { status: done }}  { /* empty — doesn't know about job_abc */ }
```

Job was created by Instance A. User's next poll request goes to Instance B. Instance B returns 404. User sees "job not found" error.

### Why not MongoDB?

You COULD store jobs in MongoDB. But there's a deeper problem:

```
With in-process job queue:

Instance A: receives POST /generate → creates job → runs job → stores result in memJobs
Instance B: receives GET /jobs/abc → checks its own memJobs → NOT FOUND

Even if you stored in MongoDB:
Instance A: receives POST /generate → creates job → STARTS RUNNING the job on Instance A
Instance B: also picks up the same job from MongoDB → ALSO STARTS RUNNING it
Result: Same job runs TWICE on two instances simultaneously!
```

The job QUEUE (not just job storage) needs to be shared. MongoDB doesn't provide job queue semantics like:
- "Give me the next unclaimed job"
- "Mark this job as claimed so no other instance takes it"
- "Atomic dequeue — exactly one instance processes each job"

Redis with BullMQ provides all of this via atomic operations (LPOP, BRPOPLPUSH, etc.).

### What Redis actually provides

```
Redis (shared between both instances):

BullMQ queue "agent-jobs":
  waiting: [job_abc, job_def, ...]  ← pending jobs
  active:  [job_ghi]                ← jobs currently being processed
  completed: [job_xyz]              ← done jobs with results

Instance A BullMQ worker: "BRPOPLPUSH waiting→active" (atomic!) → gets job_abc
Instance B BullMQ worker: same command → gets job_def (different job!)

Result: Each job is processed by exactly ONE instance.
```

MongoDB could be made to work (with careful use of `findOneAndUpdate` + locking), but Redis's data structures (lists, sorted sets) are purpose-built for exactly this pattern and much faster for it.

### In-process (no Redis) for simple single-instance deploys

```
In-process Map is fine when:
- You run ONE backend process
- Server restarts are rare / acceptable (in-flight jobs can be re-triggered by user)
- You're developing locally
- Cost: free (no Redis needed)

Redis/BullMQ is needed when:
- Multiple backend instances (horizontal scaling)
- Jobs must survive server restarts/deploys
- You need job retry on failure
- Production systems with SLA requirements
```

This is why the code has both backends — you can develop without Redis and deploy with Redis with ZERO code changes (just set `REDIS_URL` in `.env`).

---

## 17. Simple deploy vs multi-instance — what do these mean?

| Term | Meaning | Example |
|---|---|---|
| **Simple deploy** | One backend process, one server | A single Node.js process on Railway, Render, or a VPS |
| **Multi-instance** | Multiple backend processes | PM2 cluster mode with 4 workers, or multiple containers behind a load balancer |
| **Horizontal scaling** | Adding more machines/processes | Going from 1 instance to 4 because traffic grew |
| **Single-instance** | Only one process handles all traffic | Default for most small projects |

In this project:
- Development: single-instance, no Redis needed, in-process Map
- Production: single-instance currently works fine with in-process Map
- If you ever need horizontal scaling: set `REDIS_URL`, BullMQ activates automatically

---

## 18. Job Concurrency — only 3 at a time?

```js
// From jobQueue.service.js (actual code):
const worker = new Worker(
  'agent-jobs',
  async (job) => { /* run handler */ },
  { connection, concurrency: Number(process.env.JOB_CONCURRENCY || 3) }
);
```

`concurrency: 3` means: the BullMQ Worker will **pick up and actively process** at most 3 jobs simultaneously.

### What this means in practice

```
3 users submit generate requests at the same time:
  Job 1 (User A): ACTIVE → running
  Job 2 (User B): ACTIVE → running
  Job 3 (User C): ACTIVE → running

4th user submits:
  Job 4 (User D): QUEUED → waiting for a slot

When Job 1 finishes:
  Job 4 (User D): ACTIVE → now running
```

**Each job is a generateDraft or generateCarousel — each makes multiple LLM API calls.** 3 concurrent jobs means 3 simultaneous conversations with the LLM provider. LLM providers have rate limits (tokens per minute). 3 concurrent jobs keeps you within safe limits for most tiers.

**For the in-process backend:** No concurrency limit — `setImmediate` fires all jobs immediately. Works for low traffic. At high traffic, too many concurrent LLM calls will hit rate limits anyway.

**Does this affect Piscina?** No. Piscina is separate — 7 worker threads handle rasterization regardless of how many jobs are running. A job running its rasterize step just submits to Piscina and awaits.

---

## 19. What is removeOnComplete age/count? What happens to old jobs?

```js
// From jobQueue.service.js (actual code):
await bull.queue.add(type, payload, {
  attempts: 1,
  removeOnComplete: { age: 3600, count: 500 },
  removeOnFail: { age: 3600 },
});
```

**What these do:**

`removeOnComplete: { age: 3600, count: 500 }` means:
- Remove a completed job from Redis after **3600 seconds (1 hour)** OR
- If there are more than **500 completed jobs**, remove the oldest ones to stay under the cap

`removeOnFail: { age: 3600 }` means:
- Remove a failed job from Redis after 1 hour

**Why remove them?**
Redis stores everything in memory. Job results (post text, image URLs, etc.) can be large. If you keep them forever, Redis memory grows unboundedly. 1 hour is long enough for the frontend to poll and get the result.

**For in-process backend** (`pruneMem()`):
```js
// From jobQueue.service.js (actual code):
function pruneMem() {
  const now = Date.now();
  for (const [id, r] of memJobs) {
    if (r.finishedAt && now - r.finishedAt > MEM_TTL_MS) memJobs.delete(id);
    //                                           ↑ 1 hour
  }
  if (memJobs.size > MEM_MAX) {
    // ↑ 500 max
    const finished = [...memJobs.values()]
      .filter(r => r.finishedAt)
      .sort((a, b) => a.finishedAt - b.finishedAt);
    for (const r of finished.slice(0, memJobs.size - MEM_MAX)) 
      memJobs.delete(r.id);
  }
}
```

Same logic, implemented manually for the Map-based backend.

---

## 20. What exactly IS a job? What is a "long-running I/O task"?

A **job** in this codebase = one complete content generation workflow.

```
"generateDraft" job:
  Payload:  { topic, brief, provider, colorTheme, linkedinUserId, ... }
  
  Step 1: await tavilySearch(topic)            // I/O: HTTP → tavily.com
  Step 2: await callLLM(writer_prompt)         // I/O: HTTP → anthropic.com or groq.com
  Step 3: await callLLM(critic_prompt)         // I/O: (Claude only)
  Step 4: await callLLM(humanizer_prompt)      // I/O: (Claude only)
  Step 5: buildInfographicSvg(json)            // CPU: pure JS string building (~5ms)
  Step 6: await renderPool.rasterize(svg)      // CPU: worker thread (~500ms)
  Step 7: await driveUpload(png)               // I/O: HTTP → googleapis.com
  Step 8: await Post.create({...})             // I/O: TCP → MongoDB
  
  Result: { postId, postText, imageUrl, imageGoogleDriveId, ... }
```

**"Long-running I/O task" explained:**

"I/O" = Input/Output = communicating with something external (network, disk, database).

"Long-running" = takes more than a few seconds.

Individual I/O steps are fine because `await` yields the thread. But when you chain 6-8 of them, the TOTAL is 20-40 seconds. That's too long to hold an HTTP connection open. Hence: job queue.

Contrast with a fast API:
```js
// Fast endpoint — no job needed:
app.get('/posts', async (req, res) => {
  const posts = await Post.find({ userId });  // 50ms
  res.json(posts);                            // total: 60ms
});
```

Rule of thumb: if total time < 3s, handle inline. If > 3s and user needs the result, use a job queue.

---

## 21. Why does the frontend poll every second?

**Because it's the simplest reliable pattern for browser-to-server progress tracking.**

### Why not WebSocket or Server-Sent Events (SSE)?

```
WebSocket: bidirectional, full-duplex connection.
  PRO: true real-time push, no polling overhead
  CON: requires WebSocket server infrastructure
       connection management is complex
       doesn't work well with load balancers without sticky sessions
       overkill for "check status every second"

SSE (Server-Sent Events): server pushes to client.
  PRO: simpler than WebSocket, built into browsers
  CON: one long-held HTTP connection per active job
       still needs connection cleanup on job completion
       harder to debug

Polling every 1s:
  PRO: simple HTTP GET
       works with every CDN, proxy, load balancer
       stateless — any instance can answer
       easy to debug (just look at network tab)
  CON: 1 unnecessary HTTP request per second per active job
       latency: up to 1s between completion and client knowing
```

For typical usage (few concurrent users, jobs take 15-30s), polling is perfectly adequate. The 1 HTTP request per second per active job is negligible server load.

### The console "countdown" you see — what it actually is

When you generate a post, you see something like:
```
2026-06-30T10:21:04.512Z INFO  [Jobs] queued generateDraft abc123
2026-06-30T10:21:04.520Z INFO  [Jobs] started generateDraft abc123
2026-06-30T10:21:04.521Z DEBUG [HTTP] GET /api/agent/jobs/abc123 → 200 2ms
2026-06-30T10:21:05.522Z DEBUG [HTTP] GET /api/agent/jobs/abc123 → 200 1ms
2026-06-30T10:21:06.521Z DEBUG [HTTP] GET /api/agent/jobs/abc123 → 200 1ms
2026-06-30T10:21:12.834Z INFO  [Agent] Writing post (Claude)...
2026-06-30T10:21:21.124Z INFO  [Agent] Generating cover image...
2026-06-30T10:21:28.445Z INFO  [Jobs] completed generateDraft abc123 in 23.9s
2026-06-30T10:21:28.447Z DEBUG [HTTP] GET /api/agent/jobs/abc123 → 200 1ms
```

The lines appearing every second (`GET /api/agent/jobs/abc123 → 200 1ms`) — that's the **HTTP access logger** logging each poll request from the frontend. Not a timer. Not a countdown. Just the frontend polling once per second and the logger recording it.

---

## 22. Trending topics — cache or MongoDB? How is it managed?

**It's stored in MongoDB, not in a separate cache system like Redis.** But it IS caching — MongoDB is acting as the cache store.

```js
// From TrendingCache.js model (actual code):
const TrendingCacheSchema = new Schema({
  key: { type: String, default: 'singleton', unique: true },
  topics: [{ title: String, angle: String }],
  fetchedAt: Date,
  isFallback: Boolean,   // true = evergreen fallback, not real Tavily data
});
```

The cache strategy:

```
getTrendingTopics() flow:

[1] MongoDB findOne({ key: 'singleton' })
    Found and fetchedAt < 24 hours ago?
    → return cached topics (no API calls)

[2] Cache miss or stale (> 24 hours):
    → POST tavily.com/search (expensive external call)
    → LLM call to distill results into 5 structured topics
    → MongoDB updateOne({ key: 'singleton' }, { $set: { topics, fetchedAt }}, { upsert: true })
    → return fresh topics

[3] Tavily OR LLM fails:
    → Check MongoDB for stale cache (even if > 24 hours old)
    → if stale cache exists: return it (stale is better than nothing)
    → set retry in 1 hour (not 24 hours — don't block all day on one failure)
    → if NO cache at all: return hardcoded evergreen fallback topics

[4] isFallback flag:
    → set to false when real Tavily data is fetched
    → set to true when using hardcoded fallback
```

**Why MongoDB and not Redis?**
- Only ONE document, updated once per day. Not performance-critical.
- MongoDB is already there. No extra infrastructure for one document.
- Survives server restarts (Redis without persistence would lose it on restart).
- Redis is reserved for BullMQ job queue.

**Shared across ALL users:**
All users see the same 5 trending topics. Fetched once from Tavily, cached 24h, served to everyone. This is correct — trending topics are the same for everyone. Not per-user.

---

## 23. One job per user → job uses Piscina inside — how do they compose?

Yes, exactly. Here's the full stack:

```
User A clicks Generate
         │
         ▼
POST /api/agent/generate
         │
         ▼  enqueue('generateDraft', payload)
         │
┌────────▼────────────────────────────────────────────┐
│  BullMQ (or in-process Map)                         │
│  Job: generateDraft for User A                      │
│  Status: active                                     │
│                                                     │
│  Inside the job handler:                            │
│    await tavilySearch()     ← I/O, async, yields   │
│    await callLLM()          ← I/O, async, yields   │
│    await callLLM()          ← I/O, async, yields   │
│    const svg = buildSvg()   ← sync JS, fast        │
│    const png = await renderPool.rasterize(svg)      │
│              │                                      │
│    ┌─────────▼──────────────────────────────┐       │
│    │  Piscina worker thread pool             │       │
│    │  Worker 3: new Resvg(svg).render()     │       │
│    │  (CPU work on separate OS thread)       │       │
│    │  Returns PNG buffer                     │       │
│    └─────────────────────────────────────────┘       │
│              │                                      │
│    await driveUpload(png)   ← I/O, async, yields   │
│    await Post.create()      ← I/O, async, yields   │
│    return result                                    │
└─────────────────────────────────────────────────────┘
         │
         ▼
Job status → 'completed', result stored
         │
         ▼
Frontend poll returns completed job
```

The layering:
- BullMQ manages: the JOB lifecycle (queued/active/completed), durability, concurrency of FULL JOBS (3 at once)
- Piscina manages: the RENDER STEP within a job (7 workers, CPU parallelism)
- Neither interferes with the other

---

## 24. JSON.parse vs jsonrepair — what are these? Built-in?

### `JSON.parse` — built into JavaScript

`JSON.parse` is a **native JavaScript function** (built-in, no import needed). It parses a valid JSON string into a JavaScript object.

```js
JSON.parse('{"title": "Rate Limiting", "count": 5}')
// → { title: "Rate Limiting", count: 5 }

JSON.parse('{"title": "broken,}')
// → throws SyntaxError: Unexpected token }
```

**Problem:** LLMs sometimes return slightly broken JSON — a trailing comma, a missing bracket, text before/after the JSON, single quotes instead of double quotes. `JSON.parse` throws on any of these.

### `jsonrepair` — third-party library (NOT built-in)

```js
const { jsonrepair } = require('jsonrepair');  // npm install jsonrepair
```

`jsonrepair` tries to FIX broken JSON before parsing. It handles:
- Trailing commas: `{"a": 1, }` → `{"a": 1}`
- Missing closing brackets: `{"a": 1` → `{"a": 1}`
- Single quotes: `{'a': 'value'}` → `{"a": "value"}`
- Text before/after JSON: `Here is the JSON: {"a": 1} Hope that helps!` → `{"a": 1}`
- Ellipsis in arrays: `[1, 2, ...]` → `[1, 2]`

### `safeJsonParse` — combines both (custom function in this project)

```js
// Simplified version of what happens in agent.service.js:
function safeJsonParse(text) {
  // Step 1: Remove LLM reasoning blocks
  let cleaned = text.replace(/<think>[\s\S]*?<\/think>/g, '');
  
  // Step 2: Unwrap ```json ... ``` code fences
  cleaned = cleaned.replace(/```json\s*([\s\S]*?)```/g, '$1');
  cleaned = cleaned.replace(/```\s*([\s\S]*?)```/g, '$1');
  
  // Step 3: Extract JSON object or array
  const match = cleaned.match(/(\{[\s\S]*\}|\[[\s\S]*\])/);
  if (!match) return null;
  const jsonStr = match[1];
  
  // Step 4: Try standard parse
  try {
    return JSON.parse(jsonStr);
  } catch {
    // Step 5: Try repair
    try {
      return JSON.parse(jsonrepair(jsonStr));
    } catch {
      return null;  // both failed
    }
  }
}
```

**Why is this needed?**
LLMs are language models — they generate text that LOOKS like JSON but has subtle formatting errors. Some models (especially open models) are worse about this. Without repair, ~5-15% of free-tier generations would fail on JSON parsing. With repair, that drops to near zero.

---

## 25. Why is HuggingFace only a fallback? Why not primary?

HuggingFace generates a **diffusion image** (like a photo or illustration). Our primary image type is an **SVG infographic** (clean vector graphics with real text and data).

**The core problem with diffusion images for LinkedIn tech posts:**

```
Topic: "Rate Limiting in Distributed Systems"

Diffusion image generates:    What you actually need:
- Abstract purple circles     - Clear diagram showing client → limiter → API
- Vague "technology" vibes    - Real text: "Token Bucket", "99.9% uptime"
- No readable text            - Statistics and key points
- Random AI aesthetic         - Brand colors and handle
- Cannot spell words          - Accurate technical labels
```

Diffusion models fundamentally cannot produce readable text in images. FLUX.1-schnell, despite being one of the best open models, will write "Raet Limitng" or "分散システム" for "Rate Limiting" — the text is garbled at best.

**SVG infographic is ALWAYS better for tech content:**
- Perfect text, any font size
- Accurate icons (from the SVG icon library in the code)
- Theme matching your brand colors
- Structured layout (flow diagram, cards, pills)
- Scales to retina (vector)

**When diffusion IS used:**
1. `cartoon_doodle` theme — intentionally artistic, text readability not the goal
2. SVG generation failure fallback — something to show rather than an error

HuggingFace could theoretically be primary if we were making social images like "inspirational quotes on a pretty background." For technical infographics, SVG wins every time.

---

## 26. generateDraft and generateCarousel — why not in worker threads?

**Because they're I/O-bound, not CPU-bound.**

Worker threads solve **CPU-blocking**. `generateDraft` and `generateCarousel` don't block the CPU — they spend almost all their time WAITING:

```
generateDraft timeline (20 seconds total):

[0.0s - 2.0s]  await tavilySearch()     ← waiting for network
[2.0s - 9.0s]  await callLLM() writer   ← waiting for Anthropic API
[9.0s - 14.0s] await callLLM() critic   ← waiting for Anthropic API
[14.0s-18.5s]  await callLLM() humanizer← waiting for Anthropic API
[18.5s-19.0s]  buildSvg()               ← fast CPU work (~5ms)
[19.0s-19.7s]  await renderPool.rasterize()  ← worker thread (CPU)
[19.7s-20.0s]  await driveUpload()      ← waiting for network

Main thread CPU usage during all of this: ~1% of time
```

The main thread is MOSTLY FREE — it's just waiting for responses. `await` yields control back to the event loop during each wait. Other requests run during these gaps. Worker threads would add NO benefit here.

What you DO need is: **get this off the HTTP connection** (the 20-second problem). That's what the job queue solves.

The ONE CPU-heavy step inside (`renderPool.rasterize`) IS offloaded to a worker thread. So the thread boundary is exactly where it needs to be — at the rasterize call, not wrapping the whole function.

**Thread inside a job:**
```
BullMQ job (runs on main event loop, async):
  await ... await ... await ...
  await renderPool.rasterize()  ← this specific step runs on a Piscina thread
  await ... await ...
```

The job itself stays on the main thread (yielding at every `await`). Only the render step goes to a worker thread.

---

## 27. What is "diffusion"?

**Diffusion** is the AI technique used to generate images from text prompts. It's the technology behind DALL-E, Midjourney, Stable Diffusion, and FLUX.

### How it works (conceptually)

```
Step 1: Start with pure random noise (static)
        ████████████████ ← random pixels

Step 2: Repeatedly "denoise" based on your text prompt
        ░░░░████▓▓▒▒░░░ ← some structure emerging
        ▓▓▒▒░░░▒▒▓▓▓▓░░ 
        ░░░▓▓▓░░░▒▒░░▒▒
        (each step: "make this look more like 'a cartoon person'")

Step 3: After N steps, you have an image
        [coherent image of a cartoon person]
```

"Diffusion" refers to the mathematical process — it's like running a diffusion equation backwards (instead of spreading ink in water, you're concentrating random noise into an image).

**FLUX.1-schnell** = Fast (schnell = "fast" in German) version of the FLUX diffusion model. Uses only 4 denoising steps instead of the typical 20-50, making it much faster while still producing good quality.

**Diffusion vs SVG infographic in this codebase:**

| | Diffusion (HF/Pollinations) | SVG Infographic |
|---|---|---|
| **What it produces** | Photo/illustration style | Vector graphic with text + layout |
| **Text in image** | Garbled, often wrong | Perfect |
| **Data/stats** | Can't include reliably | Any content |
| **Rendering** | External API call | Local code |
| **Time** | 10-30s (model inference) | 0.5-1.5s (local rasterize) |
| **Cost** | HF token or free (Pollinations) | Free (local CPU) |
| **Resolution** | 1200×627 (landscape) | 2400×1500 (portrait) |
| **Use case** | Artistic/abstract visuals | Technical infographics |

The term "diffusion" in the codebase always refers to the HuggingFace/Pollinations path — generating an image that LOOKS like an AI illustration, not a structured infographic.

---

*All code snippets are from the actual codebase — `linkb/src/workers/render.worker.js`, `linkb/src/services/renderPool.service.js`, `linkb/src/services/infographic.service.js`, `linkb/src/services/jobQueue.service.js`, `linkb/src/services/huggingface.service.js`.*
