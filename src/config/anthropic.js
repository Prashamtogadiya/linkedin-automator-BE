const { ChatAnthropic } = require('@langchain/anthropic');

const MAX_RETRIES = 4;
const BASE_DELAY_MS = 5_000; // 5 s base delay for rate-limit backoff

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Checks whether an error looks like an Anthropic 429 / overloaded error. */
function isRateLimitError(err) {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('429') ||
    msg.includes('Too Many Requests') ||
    msg.includes('overloaded') ||
    msg.includes('rate_limit')
  );
}

// Transient socket/network failures (peer reset the connection, DNS blip,
// timeout). These are safe to retry — distinct from a 4xx that would just fail
// again. Seen under concurrency as "read ECONNRESET" / "socket hang up".
const TRANSIENT_CODES = new Set(['ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'EPIPE']);

function isTransientNetworkError(err) {
  const code = err?.code || err?.cause?.code;
  if (TRANSIENT_CODES.has(code)) return true;
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('econnreset') ||
    msg.includes('socket hang up') ||
    msg.includes('etimedout') ||
    msg.includes('network') ||
    msg.includes('eai_again')
  );
}

/** Wraps a ChatAnthropic instance with exponential-backoff retry on rate-limit errors. */
class RetryableChatAnthropic {
  constructor(llm) {
    this.llm = llm;
  }

  async invoke(messages) {
    let lastError;

    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      try {
        return await this.llm.invoke(messages);
      } catch (err) {
        lastError = err;

        if (!isRateLimitError(err) && !isTransientNetworkError(err)) {
          // Non-retryable error — re-throw immediately
          throw err;
        }

        // Exponential backoff: BASE * 2^attempt + small jitter
        const backoff = BASE_DELAY_MS * Math.pow(2, attempt);
        const jitter = Math.floor(Math.random() * 2000);
        const waitMs = backoff + jitter;

        console.warn(
          `[Anthropic] Rate limit hit (attempt ${attempt + 1}/${MAX_RETRIES}). ` +
            `Retrying in ${Math.round(waitMs / 1000)}s…`
        );
        await sleep(waitMs);
      }
    }

    const exhaustedMsg = lastError instanceof Error ? lastError.message : String(lastError);
    console.error(`[Anthropic] Rate-limit retries exhausted after ${MAX_RETRIES} attempts: ${exhaustedMsg}`);
    throw lastError;
  }
}

// Models that reject sampling params (temperature/top_p/top_k) — sending any
// returns a 400. Opus 4.7+ and Fable 5 fall in this group.
const NO_SAMPLING_PARAM_MODELS = new Set(['claude-opus-4-8', 'claude-opus-4-7', 'claude-fable-5']);

/**
 * Returns a RetryableChatAnthropic instance.
 * Reads ANTHROPIC_API_KEY from environment variables.
 * Accepts optional overrides: { temperature, maxTokens, model }.
 * Automatically omits `temperature` for models that reject sampling params.
 */
const getAnthropicLLM = (options = {}) => {
  const apiKey = process.env.ANTHROPIC_API_KEY;

  if (!apiKey) {
    throw new Error('[Anthropic] ANTHROPIC_API_KEY is not defined in environment variables.');
  }

  const model = options.model ?? 'claude-sonnet-4-5';

  const config = {
    model,
    apiKey,
    maxTokens: options.maxTokens ?? 4096,
  };

  // Only set temperature when the model accepts it (Opus 4.7+/Fable 5 400 on it).
  if (!NO_SAMPLING_PARAM_MODELS.has(model)) {
    config.temperature = options.temperature ?? 0.4;
  }

  const llm = new ChatAnthropic(config);

  const wrapped = new RetryableChatAnthropic(llm);
  wrapped.model = model; // exposed so callers can price token usage per model
  return wrapped;
};

module.exports = { RetryableChatAnthropic, getAnthropicLLM };


