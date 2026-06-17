# LinkedIn Automator — Complete Project Explanation

> Every package, every design decision, every architectural choice — explained from scratch.

---

## Table of Contents

1. [What This Project Does](#1-what-this-project-does)
2. [High-Level Architecture](#2-high-level-architecture)
3. [Directory Structure](#3-directory-structure)
4. [Backend — Every Package Explained](#4-backend--every-package-explained)
5. [Frontend — Every Package Explained](#5-frontend--every-package-explained)
6. [The 5-Stage AI Pipeline](#6-the-5-stage-ai-pipeline)
7. [LinkedIn API Integration](#7-linkedin-api-integration)
8. [Authentication & Security](#8-authentication--security)
9. [Database Schema](#9-database-schema)
10. [API Endpoint Reference](#10-api-endpoint-reference)
11. [Scheduling System](#11-scheduling-system)
12. [LinkedIn Formatting Quirks](#12-linkedin-formatting-quirks)
13. [Environment Variable Reference](#13-environment-variable-reference)
14. [Data Flow — End to End](#14-data-flow--end-to-end)

---

## 1. What This Project Does

LinkedIn Automator is a full-stack web app that:

1. **Researches** a topic using live web search (Tavily API)
2. **Writes** a LinkedIn post using Claude AI through a 5-stage pipeline
3. **Formats** the post correctly for LinkedIn's quirky rendering engine
4. **Saves** it as a draft for human review
5. **Publishes** it immediately or at a scheduled time via LinkedIn's API

The key insight: LinkedIn posts with authentic, researched content get 3-5× more engagement than generic AI slop. This pipeline tries to produce real, specific, human-feeling posts while automating the research + writing grunt work.

**Who uses it:** Engineers, developers, tech professionals who want a consistent LinkedIn presence but don't want to spend 2 hours writing one post.

---

## 2. High-Level Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                        FRONTEND (Next.js)                        │
│  Dashboard │ Generate │ History │ Queue │ Settings               │
│                   linkf/ (port 3000)                             │
└────────────────────────┬────────────────────────────────────────┘
                         │ HTTP (Axios, cookies)
                         ▼
┌─────────────────────────────────────────────────────────────────┐
│                       BACKEND (Express)                          │
│  Auth Routes │ Agent Routes │ Scheduler (cron)                  │
│                   linkb/ (port 5134)                             │
└──────┬─────────────┬──────────────┬──────────────┬──────────────┘
       │             │              │              │
       ▼             ▼              ▼              ▼
  MongoDB        Anthropic       Tavily         LinkedIn
  Atlas          Claude API      Search API     REST API
  (database)     (LLM)          (web research) (publish posts)
```

**Why separate frontend and backend?**
- Backend can be deployed independently (Railway, Fly.io, VPS)
- Frontend can be on Vercel (free, fast CDN)
- Backend can run GitHub Actions cron jobs without touching frontend
- Cleaner separation — frontend is just a UI shell

---

## 3. Directory Structure

```
linkedin-automator/
├── linkb/                          ← Backend
│   ├── src/
│   │   ├── server.js               ← Entry point (starts Express + DB + scheduler)
│   │   ├── app.js                  ← Middleware stack + route registration
│   │   ├── config/
│   │   │   ├── db.js               ← MongoDB connection
│   │   │   └── anthropic.js        ← Claude LLM setup + retry logic
│   │   ├── constants/
│   │   │   └── systemPrompts.js    ← 5 AI system prompts (Writer, Critic, Humanizer, Hashtag, Trending)
│   │   ├── controllers/
│   │   │   ├── agent.controller.js ← Handles /api/agent/* HTTP requests
│   │   │   └── auth.controller.js  ← Handles /api/auth/* HTTP requests
│   │   ├── models/
│   │   │   ├── Post.js             ← MongoDB Post schema
│   │   │   ├── User.js             ← MongoDB User schema
│   │   │   └── Token.js            ← LinkedIn OAuth token storage
│   │   ├── routes/
│   │   │   ├── agent.routes.js     ← /api/agent/* route definitions
│   │   │   └── auth.routes.js      ← /api/auth/* route definitions
│   │   ├── services/
│   │   │   ├── agent.service.js    ← Core: 5-stage post generation pipeline
│   │   │   ├── linkedin.service.js ← LinkedIn OAuth + post publishing
│   │   │   └── scheduler.service.js← node-cron job (checks scheduled posts every minute)
│   │   ├── middleware/
│   │   │   └── auth.js             ← JWT verification + LinkedIn account check
│   │   ├── utils/
│   │   │   └── encryption.js       ← AES-256-GCM token encryption
│   │   └── validations/
│   │       └── zodSchemas.js       ← Request body validation schemas
│   ├── package.json
│   └── .env                        ← Secrets (never commit this)
│
└── linkf/                          ← Frontend
    ├── src/
    │   ├── app/                    ← Next.js App Router pages
    │   │   ├── page.tsx            ← Dashboard
    │   │   ├── generate/page.tsx   ← Post generation
    │   │   ├── history/page.tsx    ← Post history
    │   │   ├── queue/page.tsx      ← Scheduled queue
    │   │   └── settings/page.tsx   ← Settings
    │   ├── components/             ← React components
    │   │   ├── auth/               ← Login/register form
    │   │   ├── generate/           ← Generation UI (form, trending, review editor)
    │   │   ├── posts/              ← Post table, edit dialog, confirm, reschedule
    │   │   ├── layout/             ← App shell, topbar, sidebar, nav links
    │   │   ├── theme/              ← Dark/light mode
    │   │   └── ui/                 ← shadcn/ui component library
    │   ├── hooks/
    │   │   ├── useAuth.tsx         ← Auth context + session state
    │   │   └── usePosts.ts         ← Post fetching + mutations
    │   └── lib/
    │       ├── api.ts              ← Axios client + all API call functions
    │       └── utils.ts            ← Utility: cn() for Tailwind class merging
    └── package.json
```

---

## 4. Backend — Every Package Explained

### Runtime & Framework

#### `express` (v4)
**What:** Minimal Node.js web framework for building HTTP APIs.
**Why chosen:** Industry standard for Node.js APIs. Extremely lightweight — no opinions about structure, you build what you need. Alternative (Fastify) is faster but Express has better ecosystem for middleware like `cors`, `cookie-parser`, etc.
**Used for:** All HTTP routing (`/api/agent/*`, `/api/auth/*`), middleware stack.

#### `dotenv`
**What:** Loads `KEY=value` pairs from `.env` file into `process.env`.
**Why chosen:** Keeps secrets out of code. Industry standard pattern. Called once at startup (`require('dotenv').config()`), then everything reads from `process.env`.
**Used for:** API keys, JWT secrets, DB URI, LinkedIn credentials.

#### `cors`
**What:** Express middleware that adds `Access-Control-Allow-Origin` headers to responses.
**Why chosen:** Browser security blocks frontend (port 3000) from calling backend (port 5134) without CORS headers. This middleware handles the OPTIONS preflight requests automatically.
**Config:** `credentials: true` required because we use cookies (httpOnly). `origin` set to `FRONTEND_URL` — never use `*` with credentials.

#### `cookie-parser`
**What:** Parses `Cookie` header on incoming requests into `req.cookies` object.
**Why chosen:** JWT tokens stored in httpOnly cookies (not localStorage) for security. This middleware makes reading them trivial: `req.cookies.access_token`.

#### `helmet` (if used)
**What:** Sets security-related HTTP headers (X-Frame-Options, Content-Security-Policy, etc.).
**Why chosen:** One-liner security hardening — prevents common web vulnerabilities like clickjacking.

### Database

#### `mongoose` (v8)
**What:** MongoDB ODM (Object Document Mapper) for Node.js. Lets you define schemas and interact with MongoDB using JavaScript objects instead of raw queries.
**Why chosen over raw MongoDB driver:** Schema validation built-in (types, required fields, defaults), middleware hooks (pre-save, post-save), automatic `createdAt`/`updatedAt` with `timestamps: true`, cleaner syntax for queries (`.find({status: 'DRAFT'})` vs raw MongoDB shell commands).
**Used for:** All three models: User, Post, Token.

**Why MongoDB over SQL (PostgreSQL)?**
- Post content is variable-length text, hashtags are arrays — MongoDB's flexible document model fits better than rigid SQL tables
- No complex joins needed (posts belong to users, that's it)
- Easy to add new fields without migrations
- Atlas free tier (512MB) is plenty for personal use

### AI & LLM

#### `@langchain/anthropic` + `langchain`
**What:** LangChain is a framework for building LLM applications. `@langchain/anthropic` is the Anthropic/Claude-specific connector.
**Why LangChain over direct Anthropic SDK?**
- `ChatAnthropic` class has built-in retry logic hooks
- `SystemMessage` / `HumanMessage` abstraction makes prompt construction clean
- Easy to swap models without rewriting call code (just change the model string)
- Future-proof: if you want to add memory, chains, or agents, the infrastructure is already there

**How it's used:**
```javascript
const llm = new ChatAnthropic({ model: 'claude-sonnet-4-5', temperature: 0.7 });
const response = await llm.invoke([
  new SystemMessage(WRITER_SYSTEM_PROMPT),
  new HumanMessage(`Topic: ${topic}\nResearch: ${research}`)
]);
const text = response.content; // Claude's response
```

#### `@anthropic-ai/sdk` (likely indirect dependency)
The underlying SDK that `@langchain/anthropic` wraps. You don't call it directly.

### Research

#### `@tavily/core`
**What:** Official Node.js SDK for Tavily Search API — an AI-optimized search engine built for LLM pipelines.
**Why Tavily over Google/Bing API?**
- Returns AI-preprocessed results: clean text, no ads, no navigation boilerplate
- Results are already chunked for LLM context windows
- Built specifically for "give this to an LLM" use cases
- Free tier: 1,000 searches/month (enough for personal use)
- Alternative (Serper, SerpAPI) requires more cleanup of raw HTML results

**Used for:**
1. Researching the post topic (5-6 sources per generation)
2. Fetching trending SWE topics (daily, cached 24 hours)

### Authentication

#### `jsonwebtoken` (JWT)
**What:** Signs and verifies JSON Web Tokens — compact, self-contained tokens that carry user data.
**Why JWT over sessions?**
- Stateless: backend doesn't need to store session data in DB for every request
- Short-lived access tokens (15 min) mean stolen tokens expire fast
- Refresh tokens (7 days) stored in DB for revocation control

**Two-token system:**
- `access_token` (15 min): Carries `{userId, linkedinUserId}`. Sent on every API request via cookie. Short life = small attack window.
- `refresh_token` (7 days): Random 64-byte string, hashed and stored in User document. Used only to get new access tokens. Stored in a separate restricted cookie (only sent to `/api/auth/refresh`).

**Token rotation:** When refresh token is used, old one is revoked, new one issued. Prevents replay attacks.

#### `bcryptjs`
**What:** Hashes passwords using bcrypt algorithm (adaptive hash function with salt).
**Why bcrypt over SHA256/MD5?**
- Designed specifically for passwords: slow by design (cost factor = 12 rounds ≈ 200ms)
- Built-in salt (random data mixed with password before hashing) prevents rainbow table attacks
- Adaptive: cost factor can be increased as hardware gets faster

**Used for:** User password hashing on register, comparison on login.

### Validation

#### `zod`
**What:** TypeScript-first schema validation library. Define a schema, parse untrusted data against it, get typed output.
**Why Zod over express-validator or Joi?**
- TypeScript-native: schema types automatically inferred (crucial when migrating to TypeScript)
- Composable: schemas can be nested, extended, transformed
- Excellent error messages out of the box

**Used for:** Validating all request bodies before they reach controllers. Example: `generateSchema` checks that `mode` is `'quick'|'detailed'`, `topic` is a non-empty string, etc.

### Scheduling

#### `node-cron`
**What:** Cron job scheduler for Node.js. Runs functions on a schedule using standard cron syntax.
**Why not setInterval?**
- Cron syntax is human-readable: `* * * * *` = every minute, `0 9 * * 1` = every Monday at 9am
- Timezone support
- Handles missed runs gracefully
- Industry standard for scheduled tasks in Node

**Used for:** Checking every minute if any scheduled posts are due for publishing.

### Encryption

#### Node.js built-in `crypto`
**What:** Node's built-in cryptography module. Used directly — no external package needed.
**Why AES-256-GCM?**
- AES-256: Military-grade symmetric encryption, 256-bit key
- GCM mode: Authenticated encryption — provides both confidentiality AND integrity (detects tampering)
- IV (initialization vector): Random 12 bytes per encryption, stored with ciphertext — means same plaintext encrypts differently each time

**Used for:** Encrypting LinkedIn OAuth tokens before storing in MongoDB. If the database is compromised, tokens are unreadable without `ENCRYPTION_KEY`.

---

## 5. Frontend — Every Package Explained

### Framework

#### `next` (Next.js 14, App Router)
**What:** React framework by Vercel. Adds file-based routing, server-side rendering, API routes, and build optimization to React.
**Why Next.js over plain React (Vite/CRA)?**
- App Router: file = page, no router configuration needed
- Server Components: some pages render on server (faster, no client JS)
- Built-in image optimization, font loading
- `next build` produces a deployable artifact, Vercel integration is one click

**App Router specifics:**
- `app/page.tsx` = `/` route
- `app/generate/page.tsx` = `/generate` route
- `app/layout.tsx` = shared layout wrapper (navbar, sidebar applied to all pages)
- `'use client'` directive needed for any component that uses hooks, events, browser APIs

#### `react` + `react-dom` (v18)
**What:** The UI library. Components = functions that return JSX.
**React 18 features used:**
- `useTransition` for non-blocking state updates
- Concurrent rendering (automatic in Next.js 14)
- `Suspense` boundaries for loading states

### Styling

#### `tailwindcss` (v3)
**What:** Utility-first CSS framework. Instead of writing CSS files, you apply pre-built utility classes directly in HTML/JSX.
**Why Tailwind over regular CSS or CSS Modules?**
- No context switching between JSX and CSS files
- Responsive design built-in: `md:flex lg:grid`
- Dark mode: `dark:bg-gray-900`
- Tree-shaken automatically — only classes you actually use end up in the bundle
- **Consistent design system** — all spacing/colors come from the config, no magic numbers

**Why utility-first feels weird at first but works:**
- `className="flex items-center gap-4 px-6 py-3 bg-blue-600 text-white rounded-lg hover:bg-blue-700"` vs a `.submit-button` CSS class that you have to track separately
- Every component is self-documenting — you see the exact styles in the JSX

#### `tailwind-merge` (`twMerge` in `utils.ts`)
**What:** Merges Tailwind class strings intelligently, resolving conflicts.
**Why needed:** If you do `cn('bg-red-500', condition && 'bg-blue-500')` without merge, both classes stay and CSS specificity determines winner unpredictably. `twMerge` removes conflicting classes.

#### `clsx`
**What:** Utility for conditionally joining classNames.
**Used as:** `cn(clsx(...), twMerge(...))` — usually wrapped in the `cn()` helper in `utils.ts`.

### UI Components

#### `@radix-ui/*` (via shadcn/ui)
**What:** Unstyled, accessible, headless React component primitives. Handles all the accessibility (ARIA attributes, keyboard navigation, focus management) without imposing any visual style.
**Why Radix?** Building accessible dialogs, dropdowns, tooltips, select menus from scratch is extremely hard. Radix solves the hard parts; Tailwind handles the styling.

**Components used:** Dialog, Select, Tabs, Tooltip, Separator, Badge

#### `shadcn/ui`
**What:** NOT a package — it's a CLI tool that copies Radix + Tailwind component code directly into your project (`components/ui/`). You own the code.
**Why shadcn over MUI/Chakra?**
- You own the source code — can modify any component without fighting the library
- No version lock-in — components are just files in your repo
- Tailwind-native — fits the existing styling approach
- Beautiful defaults that look professional immediately

**Components in `components/ui/`:** Button, Card, Input, Textarea, Label, Badge, Dialog, Select, Tabs, Separator, Tooltip, etc.

### HTTP Client

#### `axios`
**What:** Promise-based HTTP client. Makes API calls from frontend to backend.
**Why Axios over `fetch`?**
- Automatic JSON parsing (fetch needs `response.json()` manually)
- Request/response interceptors — critical for the auto-refresh token flow
- `withCredentials: true` for cookies handled cleanly
- Better error objects (includes response data on 4xx/5xx)

**Auto-refresh interceptor (critical pattern):**
```typescript
// On every 401 response:
axiosInstance.interceptors.response.use(
  (res) => res,
  async (error) => {
    if (error.response?.status === 401 && !originalRequest._retry) {
      await axiosInstance.post('/auth/refresh'); // Get new access_token cookie
      return axiosInstance(originalRequest);     // Retry original request
    }
    throw error;
  }
);
```
This means the user is never logged out due to an expired 15-min access token — it silently refreshes.

### Icons

#### `lucide-react`
**What:** Icon library — 1,000+ clean, consistent SVG icons as React components.
**Why Lucide over Font Awesome?** Tree-shakeable (only icons you import are in the bundle). No CSS file needed. Icons are SVG components, not fonts — sharper at all sizes.
**Used for:** Sparkles (generate), Calendar (schedule), CheckCircle (success), XCircle (error), etc.

### Notifications

#### `sonner`
**What:** Toast notification library for React. Shows temporary feedback messages.
**Why Sonner?** Beautiful defaults, Tailwind-compatible, stacks multiple toasts, auto-dismiss. Alternative (react-hot-toast) has similar features but Sonner is newer and cleaner.
**Used for:** "Post published!", "Failed to generate", "Scheduled for 3pm" feedback.

### Theming

#### `next-themes`
**What:** Manages dark/light mode in Next.js — persists preference in localStorage, prevents flash on load.
**Why needed?** Without next-themes, switching themes causes a white flash on page load (theme set after hydration). next-themes renders the correct theme before React hydrates.

### Date Handling

#### `date-fns` (if used) or native `Date`
**What:** Date utility library — formatting, parsing, arithmetic.
**Why:** `formatDistanceToNow(date)` is far cleaner than manual date math. `format(date, 'MMM d, yyyy h:mm a')` vs manual padding/formatting.

---

## 6. The 5-Stage AI Pipeline

Located in `linkb/src/services/agent.service.js`.

### Why 5 stages instead of one big prompt?

**Single prompt problem:** Ask Claude "write me a LinkedIn post about Rust" and you get something generic, often with buzzwords, wrong length, emoji soup. One prompt tries to do research, write, critique, humanize, AND generate hashtags simultaneously — too many competing objectives.

**Pipeline solution:** Each stage has one job. Earlier stages don't need to worry about later stages' requirements.

---

### Stage 1: Research (Tavily Search)

**Input:** `topic` (string) + optional `brief` (author's angle)
**Process:**
```javascript
const searchResults = await tavily.search(topic, {
  maxResults: 5,
  searchDepth: 'advanced'
});
```
**Output:** Formatted string:
```
[1] Title: "Rust Memory Safety in 2024"
URL: https://...
Content: ...first 500 chars of article...

[2] Title: ...
```

**Why Tavily's `advanced` depth?** Advanced search actually reads the pages (not just titles/snippets) and returns cleaner, longer content. Costs 2 credits instead of 1 but the research quality is significantly better.

---

### Stage 2: Writer Agent (Claude, temp=0.7)

**Temperature 0.7:** Higher temperature = more creative, explores more variations. Writer needs to pick interesting angles, not just regurgitate research facts.

**Key constraints enforced:**
- 150-220 word limit (not too short = shallow, not too long = LinkedIn cuts it off)
- Four post formats: Insight Drop, Problem→Lesson, Hot Take, Numbered Breakdown
- No hashtags (handled separately in Stage 5)
- No emojis (feels fake, reduces credibility)
- No banned buzzwords: "game-changer", "leverage", "unlock", "seamless", etc.
- Can't start with "I" (first word reveals nothing interesting about the topic)
- Single `*asterisk*` for bold only (not `**double**`)

**Why these rules?** Reverse-engineered from high-engagement LinkedIn posts. Posts that read like they were written by an actual practitioner outperform AI-obvious posts by 3-5×.

---

### Stage 3: Critic Agent (Claude, temp=0.3)

**Temperature 0.3:** Lower temperature = conservative, focused on correctness over creativity. Critic isn't supposed to be creative — just strict.

**What it audits:**
- Word count: counts actual words, enforces 150-220 hard limit
- Hashtag removal: strips any `#word` that slipped through
- Hook quality: first 2 lines must be specific facts, not "Let me tell you about X" vague openers
- Structure: blank lines between paragraphs, max 3 sentences per paragraph
- Bold usage: only `*single*`, never `**double**`
- Closing: must end with a sharp question or reframed insight (not "In conclusion...")

**Why a separate critic stage?** The Writer at temp=0.7 sometimes violates rules in the interest of creativity. The Critic catches these. Having one model write AND critique simultaneously leads to rationalizing its own mistakes.

---

### Stage 4: Humanizer Agent (Claude, temp=0.3)

**What it does:** Micro-edits for voice authenticity. Does NOT change structure, facts, or length.

**AI pattern removal targets:**
- "Not only X but also Y" → rewrite to direct statement
- "In conclusion" / "To summarize" → delete
- "This means that" → rephrase
- Overly balanced sentences: "On one hand... on the other hand..." → pick a side
- Rhythmic monotony: 5 sentences all 12 words long → vary lengths

**What it adds:**
- Dry parentheticals: "(turns out this matters a lot)"
- Incomplete thoughts: "three weeks of debugging. Three. Weeks."
- Natural hedging: "roughly 30%" not "approximately 28-32%"

**LinkedIn formatting applied here** (not in Writer/Critic because it ruins readability for AI):
- `*bold text*` → `𝗯𝗼𝗹𝗱 𝘁𝗲𝘅𝘁` (Unicode sans-serif bold — see Section 12)
- Backtick removal: `` `code` `` → `code`
- `(parentheses)` → `（parentheses）` (fullwidth Unicode — see Section 12)

---

### Stage 5: Hashtag Generator (Claude, temp=0.7)

**Why separate from content?** Hashtags in the post would influence the Critic/Humanizer stages. They're a separate concern.

**Input:** The post content (pre-Unicode-conversion, so model reads readable ASCII)
**Output:** Strict JSON: `["#softwaredevelopment", "#rustlang", "#systems", "#programming", "#webassembly"]`
**Rules:**
- Exactly 5 hashtags (LinkedIn algorithm sweet spot)
- Mix: 1-2 broad tags (high reach) + 2-3 niche tags (high relevance)
- All lowercase, no spaces

**JSON parsing with fallback:**
```javascript
try {
  hashtags = JSON.parse(response); // Happy path
} catch {
  hashtags = response.match(/#\w+/g); // Fallback: regex scrape
}
```

### Bonus: Trending Topics (Background, 24hr cache)

Uses Tavily to search "trending software engineering topics this week", passes results to Claude, gets back 5 topics with angles as JSON. Cached in memory for 24 hours (one API call per day instead of per user request).

---

## 7. LinkedIn API Integration

Located in `linkb/src/services/linkedin.service.js`.

### OAuth 2.0 Flow

```
1. User clicks "Connect LinkedIn"
2. Frontend → GET /api/auth/linkedin/connect
3. Backend creates state JWT (5min, carries userId)
4. Backend redirects → LinkedIn OAuth URL
   https://www.linkedin.com/oauth/v2/authorization
   ?client_id={CLIENT_ID}
   &redirect_uri={REDIRECT_URI}
   &scope=openid profile w_member_social
   &state={stateJWT}
5. User authorizes on LinkedIn
6. LinkedIn → GET /api/auth/linkedin/callback?code=xxx&state=xxx
7. Backend verifies state JWT (prevents CSRF)
8. Backend exchanges code → access token
   POST https://www.linkedin.com/oauth/v2/accessToken
9. Backend fetches user profile (for linkedinUserId)
   GET https://api.linkedin.com/v2/userinfo
10. Backend encrypts + stores tokens in Token document
11. Backend updates User.linkedinUserId
12. Backend redirects to frontend success page
```

**Why `state` JWT?** CSRF protection. When LinkedIn redirects back, the state parameter proves the callback came from a flow initiated by YOUR server for a specific user. Without it, an attacker could trick users into connecting their LinkedIn to the attacker's account.

**Scopes:**
- `openid profile`: Gets user identity (name, LinkedIn ID)
- `w_member_social`: Permission to create posts as the user — this is the core publishing scope

### Publishing a Post

```javascript
POST https://api.linkedin.com/rest/posts
Headers: 
  Authorization: Bearer {access_token}
  LinkedIn-Version: 202605
  X-Restli-Protocol-Version: 2.0.0

Body:
{
  "author": "urn:li:person:{linkedinUserId}",
  "lifecycleState": "PUBLISHED",
  "visibility": "PUBLIC",
  "commentary": "{post content}\n\n#hashtag1 #hashtag2 ...",
  "distribution": {
    "feedDistribution": "MAIN_FEED",
    "targetEntities": [],
    "thirdPartyDistributionChannels": []
  }
}
```

**Version `202605`:** LinkedIn's REST API uses date-versioned headers. This pins to the May 2025 API version — newer than the older v2 API which required different scopes and JSON structure.

**Why `x-restli-id` response header?** LinkedIn returns the created post's ID in this header, not the response body. This is a quirk of their Restli protocol. We store it as `linkedinPostId` in the Post document.

---

## 8. Authentication & Security

### JWT Access Token (15-minute expiry)

```javascript
const token = jwt.sign(
  { userId: user._id, linkedinUserId: user.linkedinUserId },
  process.env.JWT_SECRET,
  { expiresIn: '15m' }
);
res.cookie('access_token', token, {
  httpOnly: true,   // Not accessible via JavaScript (prevents XSS theft)
  secure: true,     // Only sent over HTTPS
  sameSite: 'lax',  // Protects against CSRF while allowing navigation
  maxAge: 15 * 60 * 1000
});
```

**Why httpOnly cookies instead of localStorage?**
- localStorage is accessible via JavaScript → XSS attack can steal tokens
- httpOnly cookies are invisible to JavaScript → even if XSS runs, it can't read the cookie
- The browser sends cookies automatically with each request

### Refresh Token System

**Refresh token is NOT a JWT.** It's a 64-byte random string:
```javascript
const refreshToken = crypto.randomBytes(64).toString('hex'); // 128-char hex string
```

**Why random bytes instead of JWT?** Refresh tokens need to be revocable. A JWT is self-verifying — the server can't "un-sign" one. A random token stored (hashed) in the database can be deleted/invalidated.

**Hashing before storage:**
```javascript
const tokenHash = crypto.createHash('sha256').update(refreshToken).digest('hex');
// Store tokenHash in DB, send raw refreshToken to client
// On refresh: hash the incoming token, compare with stored hashes
```
If the database leaks, hashed tokens are useless — attacker needs the raw token that only the client has.

**Token rotation:** Each refresh issues a new refresh token, invalidating the old one. This means if a token is stolen and used, the legitimate user's next refresh invalidates the stolen token (they get a new one, attacker's old one is dead).

**Max 5 concurrent sessions:** Oldest refresh token dropped when 6th is added. Prevents unbounded DB growth.

### LinkedIn Token Encryption (AES-256-GCM)

```javascript
// Encrypt before storing
function encrypt(text) {
  const iv = crypto.randomBytes(12);    // Random per encryption
  const cipher = crypto.createCipheriv('aes-256-gcm', ENCRYPTION_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag(); // GCM authentication tag
  return { iv: iv.toString('hex'), encrypted: encrypted.toString('hex'), authTag: authTag.toString('hex') };
}
```

**Why encrypt LinkedIn tokens?**
LinkedIn access tokens represent the user's account access. If someone reads your MongoDB data, they can post as any user. Encryption means the raw token is never in the database — only ciphertext + IV + auth tag.

**GCM auth tag:** Proves the ciphertext hasn't been tampered with. Decryption fails if anyone modified the stored encrypted value.

### Password Security

```javascript
const hashed = await bcrypt.hash(password, 12); // 12 rounds
// Login:
const valid = await bcrypt.compare(inputPassword, storedHash);
```

12 rounds = ~200ms per hash attempt. Makes brute-force attacks ~200ms per guess instead of microseconds.

---

## 9. Database Schema

### User Model

```javascript
{
  email: { type: String, unique: true, lowercase: true },
  name: String,
  password: String,  // bcrypt hash, never plain text
  linkedinUserId: { type: String, default: null },  // null until LinkedIn connected
  linkedinPersonUrn: { type: String, default: null }, // e.g. "urn:li:person:abc123"
  refreshTokens: [{
    tokenHash: String,      // SHA-256 hash of raw refresh token
    createdAt: Date,
    expiresAt: Date         // 7 days from creation
  }],
  createdAt, updatedAt      // auto-managed by mongoose timestamps
}
```

### Token Model (LinkedIn OAuth tokens)

```javascript
{
  userId: ObjectId,           // Ref to User
  linkedinUserId: String,     // LinkedIn's unique user ID
  platform: { type: String, default: 'linkedin' },
  accessToken: String,        // AES-256-GCM encrypted
  refreshToken: String,       // AES-256-GCM encrypted (empty if not issued)
  linkedInPersonUrn: String,  // "urn:li:person:{id}"
  createdAt, updatedAt
}
```

**Why a separate Token model?**
- LinkedIn tokens are sensitive — isolated from User document reduces blast radius
- Could support multiple OAuth providers in future (Twitter, etc.)
- Encryption logic is cleaner when the entire document is "token storage"

### Post Model

```javascript
{
  linkedinUserId: String,    // Foreign key to LinkedIn account
  topic: String,             // What was researched
  mode: { type: String, enum: ['quick', 'detailed', 'cron'] },
  postType: String,          // Optional: 'Insight', 'How-to', 'Story', etc.
  brief: String,             // Optional: user's angle for detailed mode
  rawResearch: String,       // Full Tavily search results (for debugging/regeneration)
  content: String,           // Final post text, Unicode-formatted for LinkedIn
  hashtags: [String],        // Exactly 5 hashtags
  status: { type: String, enum: ['DRAFT', 'SCHEDULED', 'PUBLISHED', 'FAILED'] },
  scheduledAt: Date,         // Set when status = SCHEDULED
  linkedinPostId: String,    // LinkedIn's post ID (after publishing)
  errorMessage: String,      // Error details (when status = FAILED)
  createdAt, updatedAt
}
```

**Status lifecycle:**
```
DRAFT → PUBLISHED (publish now)
DRAFT → SCHEDULED → PUBLISHED (schedule → cron publishes)
DRAFT → SCHEDULED → DRAFT (cancel)
PUBLISHED/SCHEDULED → FAILED (LinkedIn API error)
```

---

## 10. API Endpoint Reference

All endpoints require `Authorization` cookie (JWT access token) unless noted.
All responses: `{success: boolean, data?: any, message?: string}`

### Agent Endpoints (`/api/agent`)

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/trending` | JWT | 5 trending SWE topics (24hr cache) |
| POST | `/generate` | JWT + LinkedIn | Generate post draft |
| POST | `/:postId/publish` | JWT + LinkedIn | Publish draft now |
| POST | `/:postId/schedule` | JWT | Schedule draft |
| PATCH | `/:postId/reschedule` | JWT | Change scheduled time |
| PATCH | `/:postId` | JWT | Edit draft content/topic |
| DELETE | `/:postId/cancel` | JWT | Cancel → DRAFT |
| DELETE | `/:postId` | JWT | Delete DRAFT/FAILED post |
| GET | `/history` | JWT | All posts (optional ?status=) |
| GET | `/queue` | JWT | SCHEDULED posts (soonest first) |
| POST | `/cron` | Secret header | GitHub Actions trigger |

### Auth Endpoints (`/api/auth`)

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| POST | `/register` | Register secret header | Create account |
| POST | `/login` | None | Login |
| POST | `/refresh` | Refresh cookie | Get new access token |
| POST | `/logout` | JWT | Logout, revoke refresh token |
| GET | `/me` | JWT | Current user info |
| GET | `/linkedin/connect` | JWT | Start LinkedIn OAuth |
| GET | `/linkedin/callback` | None (OAuth callback) | OAuth redirect handler |

---

## 11. Scheduling System

Two separate scheduling mechanisms:

### node-cron (Always Running)

```javascript
cron.schedule('* * * * *', async () => {
  const duePosts = await Post.find({
    status: 'SCHEDULED',
    scheduledAt: { $lte: new Date() }
  });
  for (const post of duePosts) {
    try {
      await linkedinService.publishPost(post);
      post.status = 'PUBLISHED';
    } catch (err) {
      post.status = 'FAILED';
      post.errorMessage = err.message;
    }
    await post.save();
  }
});
```

Runs as long as the backend server is running. Fine for VPS/Railway/Fly.io deployments where the process stays alive.

### GitHub Actions Cron (`.github/workflows/cron.yml`)

Fires on a schedule (e.g., daily at 09:00 UTC). Calls `POST /api/agent/cron` with a secret. Backend generates a post on a specific topic and saves as DRAFT or publishes directly.

**Used for:** Auto-generating posts without user interaction. Good for "post every weekday" use case.

---

## 12. LinkedIn Formatting Quirks

LinkedIn's rendering engine has several non-obvious behaviors that required custom solutions:

### Problem 1: Asterisks Don't Create Bold

LinkedIn renders `*bold text*` as literal `*bold text*` — asterisks stay visible.

**Solution:** Convert to Unicode Mathematical Sans-Serif Bold:
- `A` → `𝗔` (U+1D5D4)
- `a` → `𝗮` (U+1D5EE)
- `0` → `𝟬` (U+1D7EC)

These characters LOOK bold in any font because they ARE different characters, not styled text. LinkedIn just renders them as regular characters — which happen to look bold.

```javascript
function toLinkedInBold(text) {
  return text.split('').map(ch => {
    if (ch >= 'A' && ch <= 'Z') return String.fromCodePoint(0x1D5D4 + ch.charCodeAt(0) - 65);
    if (ch >= 'a' && ch <= 'z') return String.fromCodePoint(0x1D5EE + ch.charCodeAt(0) - 97);
    if (ch >= '0' && ch <= '9') return String.fromCodePoint(0x1D7EC + ch.charCodeAt(0) - 48);
    return ch;
  }).join('');
}
```

### Problem 2: Backticks Silently Truncate Posts

If the post content contains a backtick character (`` ` ``), LinkedIn's API silently truncates the post at that point. No error, no warning — your 200-word post becomes 15 words.

**Solution:** Strip all backticks. Inline code like `` `const x = 1` `` becomes `const x = 1`.

### Problem 3: Parentheses Trigger LinkedIn's Mention Parser

LinkedIn's Android app (and sometimes web) treats `(text)` as a mention/annotation pattern and truncates or mangles the text.

**Solution:** Replace ASCII parentheses with Unicode fullwidth equivalents:
- `(` → `（` (U+FF08, FULLWIDTH LEFT PARENTHESIS)
- `)` → `）` (U+FF09, FULLWIDTH RIGHT PARENTHESIS)

These render identically in most fonts but don't trigger LinkedIn's parser.

---

## 13. Environment Variable Reference

### Backend (`linkb/.env`)

| Variable | Description | Example |
|----------|-------------|---------|
| `PORT` | Backend server port | `5134` |
| `MONGODB_URI` | MongoDB Atlas connection string | `mongodb+srv://user:pass@cluster.mongodb.net/db` |
| `ANTHROPIC_API_KEY` | Anthropic Claude API key | `sk-ant-api03-...` |
| `TAVILY_API_KEY` | Tavily Search API key | `tvly-dev-...` |
| `LINKEDIN_CLIENT_ID` | LinkedIn OAuth app client ID | `86abc123xyz` |
| `LINKEDIN_CLIENT_SECRET` | LinkedIn OAuth app secret | `abc123def456` |
| `LINKEDIN_REDIRECT_URI` | OAuth callback URL (must match LinkedIn app config exactly) | `https://yourdomain.com/api/auth/linkedin/callback` |
| `CRON_SECRET` | Secret for GitHub Actions cron trigger | any long random string |
| `JWT_SECRET` | Secret for signing JWTs | 32+ char random string |
| `ENCRYPTION_KEY` | AES-256 key for LinkedIn token encryption | 64-char hex string |
| `REGISTER_SECRET` | Secret header required to register new accounts | any string |
| `FRONTEND_URL` | Frontend origin for CORS | `http://localhost:3000` |
| `NODE_ENV` | `development` or `production` | `development` |

### Frontend (`.env.local` in `linkf/`)

| Variable | Description | Example |
|----------|-------------|---------|
| `NEXT_PUBLIC_API_URL` | Backend API base URL | `http://localhost:5134/api` |

---

## 14. Data Flow — End to End

### Full Post Generation Flow

```
1. User opens /generate page
   → TrendingTopics component fetches GET /api/agent/trending
   → Shows 5 topic cards (cached from morning's Tavily fetch)

2. User clicks a topic (or types their own)
   → GenerateForm populates topic input

3. User selects Quick or Detailed mode
   Quick: just topic + post type
   Detailed: topic + brief (personal angle)

4. User clicks "Generate"
   → POST /api/agent/generate {mode, topic, postType?, brief?}
   → JWT cookie verified
   → LinkedIn account verified (must be connected to generate)

5. Backend: agent.service.generateDraft()
   a. Creates Post in DB with status = DRAFT
   b. Tavily search(topic) → rawResearch
   c. Claude Writer (temp=0.7) → draft
   d. Claude Critic (temp=0.3) → polished
   e. Claude Humanizer (temp=0.3) → humanized, LinkedIn-formatted
   f. Claude Hashtag (temp=0.7) → ["#tag1", ...]
   g. Updates Post.content + Post.hashtags in DB
   h. Returns post object

6. Frontend: PostReviewEditor appears
   → Shows editable content textarea
   → Shows editable hashtags
   → "Publish Now" and "Schedule" buttons

7a. User clicks "Publish Now"
    → POST /api/agent/:postId/publish {content?}
    → linkedinService.publishPost()
    → LinkedIn API: POST /rest/posts
    → Post.status = PUBLISHED, Post.linkedinPostId saved
    → Frontend shows success toast

7b. User clicks "Schedule"
    → Datetime picker appears
    → POST /api/agent/:postId/schedule {scheduledAt: "2025-06-18T09:00:00Z"}
    → Post.status = SCHEDULED, Post.scheduledAt saved

8. [If scheduled] node-cron fires next minute
   → Finds post where scheduledAt <= now AND status = SCHEDULED
   → linkedinService.publishPost()
   → Post.status = PUBLISHED
   → (If error) Post.status = FAILED, Post.errorMessage saved

9. Dashboard stats update
   → Next visit to / shows updated Published/Scheduled counts
```

---

*This document covers every aspect of the LinkedIn Automator as of June 2025.*
