// ---------------------------------------------------------------------------
// Anthropic token pricing → USD cost of a single API call.
//
// Anthropic exposes NO "credits remaining" endpoint, so we self-track spend:
// every Messages API response carries a `usage` object, and we convert those
// token counts to dollars here using the public per-1M-token rates.
//
// Cache pricing (when prompt caching is used): write = 1.25x base input,
// read = 0.1x base input (5-minute cache). This app doesn't cache today, but
// the math is included so the numbers stay correct if caching is added later.
// ---------------------------------------------------------------------------

// USD per 1,000,000 tokens. Source: Anthropic public pricing.
const PER_MILLION = {
  'claude-fable-5': { input: 10, output: 50 },
  'claude-mythos-5': { input: 10, output: 50 },
  'claude-opus-4-8': { input: 5, output: 25 },
  'claude-opus-4-7': { input: 5, output: 25 },
  'claude-opus-4-6': { input: 5, output: 25 },
  'claude-sonnet-4-6': { input: 3, output: 15 },
  'claude-sonnet-4-5': { input: 3, output: 15 },
  'claude-haiku-4-5': { input: 1, output: 5 },
};

// Sonnet-class fallback for any unrecognised model id.
const DEFAULT_RATES = { input: 3, output: 15 };

/**
 * Resolves per-1M rates for a model id. Handles dated ids (e.g.
 * "claude-opus-4-8-20260....") by longest-prefix match against the table.
 */
function ratesFor(model) {
  if (!model) return DEFAULT_RATES;
  if (PER_MILLION[model]) return PER_MILLION[model];
  const key = Object.keys(PER_MILLION)
    .filter((k) => model.startsWith(k))
    .sort((a, b) => b.length - a.length)[0];
  return key ? PER_MILLION[key] : DEFAULT_RATES;
}

/**
 * Converts an Anthropic `usage` object to a precise USD cost + a normalised
 * token breakdown. `usage` fields: input_tokens, output_tokens,
 * cache_creation_input_tokens, cache_read_input_tokens.
 */
function costOfUsage(model, usage = {}) {
  // Free providers (Groq etc.) are not Anthropic-priced — never charge credit
  // for them. Anthropic model ids all start with "claude-".
  if (model && !String(model).startsWith('claude')) {
    return {
      cost: 0,
      input: usage.input_tokens || usage.prompt_tokens || 0,
      output: usage.output_tokens || usage.completion_tokens || 0,
      cacheWrite: 0,
      cacheRead: 0,
    };
  }

  const r = ratesFor(model);
  const input = usage.input_tokens || 0;
  const output = usage.output_tokens || 0;
  const cacheWrite = usage.cache_creation_input_tokens || 0;
  const cacheRead = usage.cache_read_input_tokens || 0;

  const inRate = r.input / 1e6;
  const outRate = r.output / 1e6;

  const cost =
    input * inRate +
    output * outRate +
    cacheWrite * inRate * 1.25 +
    cacheRead * inRate * 0.1;

  return { cost, input, output, cacheWrite, cacheRead };
}

module.exports = { PER_MILLION, ratesFor, costOfUsage };
