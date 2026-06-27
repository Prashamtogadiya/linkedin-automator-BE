// ---------------------------------------------------------------------------
// Provider-agnostic LLM layer.
//
// The app can run on two "providers":
//   • 'claude' → Anthropic (paid, best quality). Used when credit is loaded.
//   • 'free'   → Groq (free, fast). Default when Anthropic credit runs out.
//
// Every call site asks for a provider; resolveProvider() falls back gracefully
// when the requested provider has no API key, so the app never breaks. The
// frontend toggle simply sends `provider`, so switching back to Claude once
// credit is topped up needs NO code change.
//
// Groq is OpenAI-compatible, so it's called over plain REST (axios) — no extra
// npm dependency required.
// ---------------------------------------------------------------------------
const axios = require('axios');
const { getAnthropicLLM } = require('./anthropic');

const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';

// Per-provider model map.
//   text → writer / critic / humanizer / hashtags / trending / image-prompt
//   svg  → the high-reasoning SVG infographic generator
// Override any of these via env without touching code.
const PROVIDER_MODELS = {
  claude: {
    text: process.env.CLAUDE_TEXT_MODEL || 'claude-sonnet-4-5',
    svg: process.env.CLAUDE_SVG_MODEL || 'claude-opus-4-8',
  },
  free: {
    // write → the single high-quality post pass. gpt-oss-120b (OpenAI open
    // model) with low reasoning effort is the strongest free writer on Groq and
    // genuinely Claude-tier. Its own 8k-TPM bucket, used by just this one call.
    write: process.env.GROQ_WRITE_MODEL || 'openai/gpt-oss-120b',
    // text → utility calls (hashtags, trending JSON). Dense 70B, separate 12k bucket.
    text: process.env.GROQ_TEXT_MODEL || 'llama-3.3-70b-versatile',
    // svg → diffusion image-prompt + the JSON content for the code-rendered
    // infographic. Layout is done in code now, so the model only writes content.
    svg: process.env.GROQ_SVG_MODEL || 'llama-3.3-70b-versatile',
  },
};

// LinkedIn posts are ~220 words (~400 tokens). Groq reserves prompt+max_tokens
// against the per-minute token budget, so a bloated max_tokens needlessly
// triggers 429s. Keep text generous-but-tight; SVG needs the full budget.
const GROQ_TEXT_MAX_TOKENS = Number(process.env.GROQ_TEXT_MAX_TOKENS) || 1500;

// App-wide default when a request doesn't specify a provider (e.g. cron).
const DEFAULT_PROVIDER = (process.env.DEFAULT_AI_PROVIDER || 'free').toLowerCase();

const hasClaude = () => Boolean(process.env.ANTHROPIC_API_KEY);
const hasGroq = () => Boolean(process.env.GROQ_API_KEY);

/**
 * Resolves the effective provider from a requested one ('claude' | 'free').
 * Falls back to whichever key exists so the app keeps working whether or not
 * Anthropic credit is loaded.
 */
function resolveProvider(requested) {
  const p = (requested || DEFAULT_PROVIDER).toLowerCase();
  if (p === 'claude') return hasClaude() ? 'claude' : 'free';
  // 'free' (or anything unrecognised) → Groq, unless Groq isn't configured.
  if (!hasGroq() && hasClaude()) return 'claude';
  return 'free';
}

/** Model id for a resolved provider + role ('text' | 'svg'). */
function modelFor(provider, role = 'text') {
  const set = PROVIDER_MODELS[provider] || PROVIDER_MODELS.free;
  return set[role] || set.text;
}

/** Converts LangChain message objects to OpenAI/Groq {role, content} form. */
function toGroqMessages(messages) {
  return messages.map((m) => {
    const t = typeof m._getType === 'function' ? m._getType() : m.role;
    const role =
      t === 'system' ? 'system' : t === 'ai' || t === 'assistant' ? 'assistant' : 'user';
    const content = typeof m.content === 'string' ? m.content : String(m.content ?? '');
    return { role, content };
  });
}

const GROQ_MAX_RETRIES = 5;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Calls Groq's OpenAI-compatible chat endpoint with backoff on rate limits.
 * Groq counts (prompt + max_tokens) against a per-minute token budget; when the
 * minute's budget is exhausted it returns 429 with a `retry-after` (seconds).
 * We honor that header (capped) and retry, so a busy pipeline waits for the
 * bucket to refill instead of hard-failing into the gradient fallback.
 */
async function groqChat({ model, messages, maxTokens = 1500, temperature = 0.4 }) {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error('[Groq] GROQ_API_KEY is not defined in environment variables.');

  const body = { model, messages, max_tokens: maxTokens, temperature };
  // gpt-oss models are reasoning models: without a low effort cap they spend the
  // entire token budget "thinking" and return EMPTY content. 'low' keeps the
  // hidden reasoning to ~tens of tokens so the budget goes to the actual answer.
  if (/gpt-oss/i.test(model)) body.reasoning_effort = process.env.GROQ_REASONING_EFFORT || 'low';

  let lastErr;
  for (let attempt = 0; attempt < GROQ_MAX_RETRIES; attempt++) {
    let response;
    try {
      response = await axios.post(
        GROQ_URL,
        body,
        {
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
          timeout: 120000,
          validateStatus: null,
        }
      );
    } catch (err) {
      // axios throws (no HTTP response) on socket/network failures — peer reset,
      // DNS blip, timeout. Seen under concurrency as "read ECONNRESET". These are
      // transient: back off and retry like a 503 instead of hard-failing.
      lastErr = err;
      const code = err?.code || err?.cause?.code;
      const transient =
        ['ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'EPIPE'].includes(code) ||
        /econnreset|socket hang up|timeout|network/i.test(String(err?.message || ''));
      if (!transient || attempt === GROQ_MAX_RETRIES - 1) throw err;
      const waitMs = Math.min(2 ** attempt * 2 * 1000 + 500, 30000);
      console.warn(
        `[Groq] network error ${code || err.message} (attempt ${attempt + 1}/${GROQ_MAX_RETRIES}). Retrying in ${Math.round(waitMs / 1000)}s…`
      );
      await sleep(waitMs);
      continue;
    }

    if (response.status === 200) {
      const text = response.data?.choices?.[0]?.message?.content ?? '';
      return { text, usage: response.data?.usage ?? {} };
    }

    // 429 = rate limited, 503 = model warming → both retryable.
    if (response.status === 429 || response.status === 503) {
      const retryAfter = parseFloat(response.headers['retry-after']);
      // Honor server hint, else exponential backoff. Cap so we never hang long.
      const waitMs = Math.min(
        (Number.isFinite(retryAfter) ? retryAfter : 2 ** attempt * 2) * 1000 + 500,
        30000
      );
      lastErr = new Error(
        `[Groq] ${response.status} on ${model}: ${response.data?.error?.message || 'rate limited'}`
      );
      if (attempt < GROQ_MAX_RETRIES - 1) {
        console.warn(
          `[Groq] ${response.status} (attempt ${attempt + 1}/${GROQ_MAX_RETRIES}). Retrying in ${Math.round(waitMs / 1000)}s…`
        );
        await sleep(waitMs);
        continue;
      }
      // Out of retries on a rate limit → throw a clean, user-facing message
      // (the raw Groq dump is noise to the end user).
      throw new Error(
        'Free AI tier is rate-limited right now (Groq tokens-per-minute). Wait ~30s and retry, or switch the engine to Claude.'
      );
    }

    // Non-retryable (or out of retries) → throw with the server's message.
    throw new Error(
      `[Groq] ${response.status} on ${model}: ${response.data?.error?.message || JSON.stringify(response.data)}`
    );
  }
  throw lastErr;
}

/** Minimal wrapper mirroring RetryableChatAnthropic's .invoke()/.model API. */
class GroqLLM {
  constructor({ model, maxTokens, temperature }) {
    this.model = model;
    this.provider = 'free';
    this.maxTokens = maxTokens ?? GROQ_TEXT_MAX_TOKENS;
    this.temperature = temperature ?? 0.4;
  }

  async invoke(messages) {
    const { text, usage } = await groqChat({
      model: this.model,
      messages: toGroqMessages(messages),
      maxTokens: this.maxTokens,
      temperature: this.temperature,
    });
    // Shaped like a LangChain AIMessage so existing llmText()/credit code works.
    // Map Groq's usage into the Anthropic field names the credit tracker reads
    // (cost stays $0 via the non-claude guard, but token counts still surface).
    return {
      content: text,
      response_metadata: {
        usage: { input_tokens: usage.prompt_tokens || 0, output_tokens: usage.completion_tokens || 0 },
      },
    };
  }
}

/**
 * Returns an LLM with a uniform .invoke(messages) + .model + .provider API.
 * Drop-in replacement for getAnthropicLLM() — routes to Anthropic or Groq.
 */
function getLLM({ provider, model, maxTokens, temperature } = {}) {
  const prov = resolveProvider(provider);
  const resolvedModel = model || modelFor(prov, 'text');

  if (prov === 'claude') {
    const llm = getAnthropicLLM({ model: resolvedModel, maxTokens, temperature });
    llm.provider = 'claude';
    return llm;
  }

  return new GroqLLM({ model: resolvedModel, maxTokens, temperature });
}

/**
 * One-shot completion with full control over the request body. Mirrors the old
 * anthropicDirect(): returns { text, usage, model, provider }. Used by the SVG
 * infographic path. Routes to Anthropic REST or Groq based on provider.
 */
async function llmDirect({ provider, model, system, user, maxTokens = 8192 }) {
  const prov = resolveProvider(provider);
  const resolvedModel = model || modelFor(prov, 'svg');

  if (prov === 'claude') {
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) throw new Error('[Anthropic] ANTHROPIC_API_KEY is not defined.');

    const response = await axios.post(
      'https://api.anthropic.com/v1/messages',
      { model: resolvedModel, max_tokens: maxTokens, system, messages: [{ role: 'user', content: user }] },
      {
        headers: {
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
          'content-type': 'application/json',
        },
        timeout: 120000,
      }
    );

    const blocks = response.data?.content ?? [];
    const text = blocks.map((b) => (b.type === 'text' ? b.text : '')).join('');
    return { text, usage: response.data?.usage ?? {}, model: response.data?.model ?? resolvedModel, provider: 'claude' };
  }

  const { text, usage } = await groqChat({
    model: resolvedModel,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    maxTokens,
  });
  return { text, usage, model: resolvedModel, provider: 'free' };
}

module.exports = { getLLM, llmDirect, resolveProvider, modelFor, PROVIDER_MODELS };
