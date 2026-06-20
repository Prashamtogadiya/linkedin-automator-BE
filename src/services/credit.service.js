const { CreditUsage } = require('../models/CreditUsage');
const { costOfUsage } = require('../config/pricing');

const SINGLETON = 'singleton';

/** Reads ANTHROPIC_CREDIT_USD from env (seed for the prepaid amount). */
function seedCredit() {
  const v = Number(process.env.ANTHROPIC_CREDIT_USD);
  return Number.isFinite(v) && v >= 0 ? v : 0;
}

/** Returns the singleton ledger doc, creating it on first use. */
async function getDoc() {
  let doc = await CreditUsage.findOne({ key: SINGLETON });
  if (!doc) {
    doc = await CreditUsage.create({ key: SINGLETON, startingCreditUsd: seedCredit() });
  }
  return doc;
}

/**
 * Normalises a LangChain AIMessage into a raw-Anthropic `usage` shape.
 * Prefers response_metadata.usage (native fields incl. cache); falls back to
 * the LangChain-normalised usage_metadata.
 */
function usageFromLangChain(resp) {
  const meta = resp?.response_metadata?.usage;
  if (meta && (meta.input_tokens != null || meta.output_tokens != null)) return meta;

  const um = resp?.usage_metadata;
  if (um) {
    return {
      input_tokens: um.input_tokens || 0,
      output_tokens: um.output_tokens || 0,
      cache_creation_input_tokens: um.input_token_details?.cache_creation || 0,
      cache_read_input_tokens: um.input_token_details?.cache_read || 0,
    };
  }
  return {};
}

/**
 * Atomically folds one call's usage into the global ledger.
 * Returns { cost, input, output, cacheWrite, cacheRead } for the caller to
 * attribute to a specific post if it wants.
 */
async function recordUsage(model, usage) {
  const c = costOfUsage(model, usage);
  await CreditUsage.updateOne(
    { key: SINGLETON },
    {
      $setOnInsert: { startingCreditUsd: seedCredit() },
      $inc: {
        totalSpentUsd: c.cost,
        totalInputTokens: c.input,
        totalOutputTokens: c.output,
        totalCacheWriteTokens: c.cacheWrite,
        totalCacheReadTokens: c.cacheRead,
        totalCalls: 1,
      },
    },
    { upsert: true }
  );
  return c;
}

/** Convenience: record usage straight from a LangChain response. */
async function recordLangChain(model, resp) {
  return recordUsage(model, usageFromLangChain(resp));
}

/** Bumps the post counter (one generated draft = one post). */
async function incrementPosts(n = 1) {
  await CreditUsage.updateOne(
    { key: SINGLETON },
    { $setOnInsert: { startingCreditUsd: seedCredit() }, $inc: { totalPosts: n } },
    { upsert: true }
  );
}

/** Public, all-users-visible credit snapshot. */
async function getStatus() {
  const doc = await getDoc();
  const spent = doc.totalSpentUsd || 0;
  const starting = doc.startingCreditUsd || 0;
  const totalTokens = (doc.totalInputTokens || 0) + (doc.totalOutputTokens || 0);

  return {
    startingCreditUsd: starting,
    totalSpentUsd: spent,
    remainingUsd: starting > 0 ? Math.max(starting - spent, 0) : null,
    totalInputTokens: doc.totalInputTokens || 0,
    totalOutputTokens: doc.totalOutputTokens || 0,
    totalTokens,
    totalCalls: doc.totalCalls || 0,
    totalPosts: doc.totalPosts || 0,
    avgCostPerPostUsd: doc.totalPosts > 0 ? spent / doc.totalPosts : 0,
    updatedAt: doc.updatedAt,
  };
}

/** Sets the prepaid credit amount (call after loading/topping up the key). */
async function setStartingCredit(usd) {
  const doc = await getDoc();
  doc.startingCreditUsd = Math.max(Number(usd) || 0, 0);
  await doc.save();
  return getStatus();
}

module.exports = {
  usageFromLangChain,
  recordUsage,
  recordLangChain,
  incrementPosts,
  getStatus,
  setStartingCredit,
};
