import { ChatAnthropic } from '@langchain/anthropic';
import { BaseMessage } from '@langchain/core/messages';

const MAX_RETRIES = 4;
const BASE_DELAY_MS = 5_000; // 5 s base delay for rate-limit backoff

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Checks whether an error looks like an Anthropic 429 / overloaded error. */
function isRateLimitError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('429') ||
    msg.includes('Too Many Requests') ||
    msg.includes('overloaded') ||
    msg.includes('rate_limit')
  );
}

/** Wraps a ChatAnthropic instance with exponential-backoff retry on rate-limit errors. */
export class RetryableChatAnthropic {
  private llm: ChatAnthropic;

  constructor(llm: ChatAnthropic) {
    this.llm = llm;
  }

  async invoke(messages: BaseMessage[]): Promise<Awaited<ReturnType<ChatAnthropic['invoke']>>> {
    let lastError: unknown;

    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      try {
        return await this.llm.invoke(messages);
      } catch (err) {
        lastError = err;

        if (!isRateLimitError(err)) {
          // Non-rate-limit error — re-throw immediately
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

    throw lastError;
  }
}

/**
 * Returns a RetryableChatAnthropic instance backed by claude-sonnet-4-5.
 * Reads ANTHROPIC_API_KEY from environment variables.
 */
export const getAnthropicLLM = (): RetryableChatAnthropic => {
  const apiKey = process.env.ANTHROPIC_API_KEY;

  if (!apiKey) {
    throw new Error('[Anthropic] ANTHROPIC_API_KEY is not defined in environment variables.');
  }

  const llm = new ChatAnthropic({
    model: 'claude-sonnet-4-5',
    temperature: 0.4,
    apiKey,
    maxTokens: 4096,
  });

  return new RetryableChatAnthropic(llm);
};
