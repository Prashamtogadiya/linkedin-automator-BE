# F7 — Multi-Key Groq Pool (Rate-Limit Scaling)

**Status:** Design / discussion only. No code written yet.
**Goal:** Multiply the free-tier Groq throughput by pooling API keys from several
Groq accounts, so concurrent user generations stop queueing behind a single
8k-TPM bucket and stop hard-failing with 429.

---

## 1. The Problem Today

Every Groq call in the app goes through one function — `groqChat()` in
`linkb/src/config/llm.js` — and it reads exactly one credential:

```js
const apiKey = process.env.GROQ_API_KEY;
```

Groq's free tier meters **per account (per key)**, and each *model* has its own
per-minute bucket. Rough current ceilings:

| Model                       | Role in app        | ~TPM | ~RPM |
|-----------------------------|--------------------|------|------|
| `openai/gpt-oss-120b`       | main post writer   | 8k   | 30   |
| `llama-3.3-70b-versatile`   | hashtags / SVG JSON| 12k  | 30   |

Groq charges `prompt_tokens + max_tokens` against the bucket **up front** (not
actual completion tokens). A single post-generation pipeline fires several calls
(writer → critic → humanizer → hashtags → image-prompt). One carousel is even
heavier. So a single user's generation can consume most of an 8k minute alone.

Now add concurrency: the job queue (`jobQueue.service.js`) runs
`JOB_CONCURRENCY` jobs in parallel (default **3**). Three users generating at
the same minute → 3× the token draw against **one shared bucket** → the built-in
backoff kicks in, retries up to 5 times honoring `retry-after`, and if the
minute never clears, the user gets:

> "Free AI tier is rate-limited right now (Groq tokens-per-minute). Wait ~30s…"

**Root cause:** throughput is capped at *one account's* limits regardless of how
many users are active. We want to raise the ceiling without paying for Claude.

---

## 2. The Core Idea

Hold N Groq API keys (from N separate accounts). Instead of always reading
`GROQ_API_KEY`, a **key pool** picks the best available key for each request. N
keys ≈ N× the effective TPM/RPM ceiling (roughly — see problems below).

Config shape (backward compatible):

```
GROQ_API_KEYS=gsk_aaa...,gsk_bbb...,gsk_ccc...
# falls back to the existing single GROQ_API_KEY if the plural is unset
```

`groqChat()` stops reading the env directly and instead asks the pool:
`const key = pool.acquire(model)` → make the request → `pool.report(key, model, outcome)`.

---

## 3. Key-Selection Strategies (pick one)

| Strategy | How | Pro | Con |
|---|---|---|---|
| **Round-robin** | next key each call, wrap around | trivial, stateless-ish | ignores which key is already hot; can hand out a key that's mid-429 |
| **Least-recently-used** | pick key idle longest | spreads load in time | still blind to actual token budget |
| **Cooldown-aware (recommended)** | skip any key currently in a `retry-after` cooldown for that model; among the rest pick least-recently-used | avoids known-bad keys, self-heals | needs per-(key,model) state |
| **Token-budget accounting** | track tokens spent per key per rolling minute, pick the one with most headroom | most precise | complex; must estimate `prompt+max_tokens` before the call; clock/rounding drift |

**Recommendation:** start with **cooldown-aware round-robin**. It's simple and
captures 90% of the win: when a key returns 429, mark `{key, model}` as cooling
until its `retry-after` expires, and the pool routes new requests to the other
keys automatically. Token-budget accounting is a later refinement if 429s still
cluster.

---

## 4. Problems to Discuss (the important part)

### 4.1 Groq Terms of Service — the real risk
Running **multiple free accounts to bypass rate limits** may violate Groq's ToS
and risks **all** those keys getting banned at once. This is the biggest
non-technical risk. Options:
- Accept the risk knowingly (personal project, low volume).
- Use keys that legitimately belong to different people (you + teammates), each
  consenting.
- Treat the pool as future-proofing and instead put **one** paid/dev-tier key in
  it. The pooling code doesn't care *why* there are multiple keys.

**Decision needed from you:** are these truly separate accounts you control, and
are you OK with the ban risk?

### 4.2 Per-model buckets, not per-key
Each key has a *separate* bucket **per model**. gpt-oss-120b being rate-limited on
key A says nothing about llama on key A. So cooldown state must be keyed by
`(apiKey, model)`, not just `apiKey`. Otherwise one hot model needlessly benches a
key that's fine for the other model.

### 4.3 State sharing across processes (the hard one)
The pool's "which key is cooling down / whose turn is next" state is **in-memory**.
That's fine only if there is exactly one Node process making Groq calls.

Reality check on this app:
- **In-process job queue** (default): single process → in-memory pool works.
- **BullMQ + Redis** (`REDIS_URL` set): the worker *can* be scaled to multiple
  instances/dynos. Then each process has its **own** pool state and they'd both
  independently think "key A is free" → collisions and 429s return.

Options:
- **A. Single-worker assumption** — document that Groq pooling assumes one worker
  process; in-memory state. Simplest. Fine if you never run >1 backend instance.
- **B. Shared state in Redis** — store cooldowns + a round-robin cursor in Redis
  (you already have it when BullMQ is on). Correct under horizontal scale, more
  code, adds a Redis round-trip per acquire.
- **C. Sticky partition** — assign key subsets to workers (worker 0 → keys[0,2],
  worker 1 → keys[1,3]). No shared state, but wastes headroom when workers are
  unevenly loaded.

**Recommendation:** ship **A** now (in-memory, single worker — matches current
default deployment), but structure the pool behind a small interface so **B**
(Redis-backed) can drop in later without touching call sites. Note it explicitly
in code so nobody scales the worker and silently reintroduces 429s.

### 4.4 Concurrency race inside one process
Even single-process, `concurrency: 3` means three `acquire()` calls can interleave
before any `report()`. Round-robin cursor increment must be synchronous/atomic
(JS is single-threaded, so a plain `cursor = (cursor+1) % n` between `await`s is
safe as long as selection happens without an `await` in the middle). Token-budget
accounting is far more race-prone — another reason to start with cooldown-aware.

### 4.5 What happens when ALL keys are cooling down
Need a defined fallback order:
1. All keys 429 for the requested model → wait for the **soonest** cooldown to
   expire (min of the `retry-after`s) and retry, OR
2. Fall through to the existing per-request backoff (current behavior), OR
3. Escalate to Claude if `ANTHROPIC_API_KEY`/credit exists (graceful upgrade).

**Decision needed:** on total exhaustion, prefer "wait" or "switch to Claude"?

### 4.6 Fairness / starvation
Round-robin at the *request* level doesn't equal fairness at the *token* level
(one request might be a 6k-token carousel, the next a 200-token hashtag call).
Acceptable for v1; note it. Token accounting fixes it later.

### 4.7 Retry-after is per key, not global
Today a 429 backs off the whole call. With a pool, a 429 should **not** sleep the
request — it should re-`acquire()` a *different* key immediately and only sleep if
every key is cold. This changes the retry loop shape in `groqChat()`.

### 4.8 Observability & security
- **Never log full keys.** Log a masked id (`gsk_aaa…` last-4, or index `key#2`).
- Add a counter per key: requests, 429s, tokens — helps spot a dead/banned key.
- A permanently failing key (401/invalid) should be **ejected** from the pool for
  the process lifetime, not retried every rotation.

### 4.9 Cost tracking unaffected
Free provider stays `$0` (the credit tracker already guards on non-Claude). Token
counts still surface per the existing `usage` mapping. No change needed.

### 4.10 Uneven account limits
If one account has different (e.g. higher dev-tier) limits, round-robin
under-uses it. Optional per-key weight in config later. Skip for v1.

---

## 5. Proposed Shape (for when you approve)

New module `linkb/src/config/groqKeyPool.js`:

```
loadKeys()            // GROQ_API_KEYS csv → [] ; fallback to GROQ_API_KEY
acquire(model)        // → { key, id } skipping (key,model) in cooldown, round-robin
report(id, model, r)  // r = { ok } | { status:429, retryAfterMs } | { fatal:true }
stats()               // masked per-key counters for a debug endpoint
```

`groqChat()` change (sketch, not final):
- remove direct `process.env.GROQ_API_KEY` read
- wrap the attempt loop: `acquire` → request → on 429 `report` cooldown and
  `acquire` a *different* key instead of sleeping, until keys exhausted → then
  sleep on the soonest cooldown (or escalate per §4.5).

Everything else (models, max_tokens, reasoning_effort, network-error retry, the
LangChain-shaped return) stays identical. Blast radius = one file plus a new
module. `getLLM`/`llmDirect` call sites unchanged.

---

## 6. Open Questions for You

1. **§4.1** — Are the extra keys separate accounts you control, and are you OK
   with the ToS/ban risk? How many keys (2? 3?)?
2. **§4.3** — Will the backend ever run >1 worker instance? If "no / not soon",
   we ship the simple in-memory pool. If "yes", we do Redis-backed state now.
3. **§4.5** — On total exhaustion: **wait for refill**, or **fall back to Claude**?
4. Do you want the masked per-key stats debug endpoint in v1, or later?

Answer these and I'll turn this into an implementation plan.
