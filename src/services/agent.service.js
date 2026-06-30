const axios = require('axios');
const sharp = require('sharp');
const { SystemMessage, HumanMessage } = require('@langchain/core/messages');
const { Post } = require('../models/Post');
const { TrendingCache } = require('../models/TrendingCache');
const { getLLM, llmDirect, resolveProvider, modelFor } = require('../config/llm');
const {
  FREE_MODEL_DISCIPLINE,
  COMBINED_WRITER_SYSTEM_PROMPT,
  getPostTypeDirective,
  INFOGRAPHIC_CONTENT_SYSTEM_PROMPT,
  DEV_POSTER_CONTENT_SYSTEM_PROMPT,
  WRITER_SYSTEM_PROMPT,
  CRITIC_SYSTEM_PROMPT,
  HUMANIZER_SYSTEM_PROMPT,
  HASHTAG_SYSTEM_PROMPT,
  TRENDING_SYSTEM_PROMPT,
  IMAGE_PROMPT_SYSTEM_PROMPT,
  CARTOON_IMAGE_PROMPT_SYSTEM_PROMPT,
  CAROUSEL_VISUAL_DECK_PROMPT,
  COLOR_THEMES,
  getSvgInfographicPrompt,
} = require('../constants/systemPrompts');
const { LinkedInService } = require('./linkedin.service');
const renderPool = require('./renderPool.service');
const { buildCarouselSlideSvg } = require('./carouselSlide.service');
const { generateImage } = require('./huggingface.service');
const { buildInfographicSvg, sanitizeSvgTextNodes } = require('./infographic.service');
const { resolveFonts } = require('../constants/fonts');
const { uploadImage, deleteImage, downloadImage } = require('./googleDrive.service');
const CreditService = require('./credit.service');
const { logger } = require('../utils/logger');
const { jsonrepair } = require('jsonrepair');

// Themes rendered by the diffusion image model instead of the SVG path.
// (SVG gives crisp text; diffusion gives illustrated cartoon characters but
// can't spell — so it's opt-in per theme, never the silent default.)
const DIFFUSION_THEMES = new Set(['cartoon_doodle']);

// LinkedIn Images API limits (official): formats JPG/PNG/GIF only, and the
// pixel count (width × height) must be < 36,152,320. Keep a safety margin and
// also cap the longest side so uploads stay well-formed and fast.
const LINKEDIN_MAX_PIXELS = 36_152_320;
const SAFE_MAX_PIXELS = Math.floor(LINKEDIN_MAX_PIXELS * 0.9); // ~32.5M
const MAX_EDGE = 4000;

/**
 * Normalizes a user-uploaded image for the LinkedIn Images API:
 *   - enforces an allowed format (animated GIF kept as GIF; everything else
 *     re-encoded to PNG when it has transparency, otherwise JPEG),
 *   - downscales so width × height < the pixel cap and the longest side ≤ MAX_EDGE,
 *   - applies EXIF orientation then strips all metadata (privacy + smaller file).
 * Returns { buffer, mime, ext, width, height }. Throws on unreadable input.
 */
async function normalizeImageForLinkedIn(inputBuffer) {
  let meta;
  try {
    meta = await sharp(inputBuffer, { animated: true, failOn: 'none' }).metadata();
  } catch {
    throw new Error('Unsupported or corrupt image file. Use JPG, PNG or GIF.');
  }

  const isAnimated = (meta.pages || 1) > 1;
  const srcWidth = meta.width || 0;
  const srcHeight = (isAnimated ? meta.pageHeight : meta.height) || meta.height || 0;

  // Animated GIF stays an (animated) GIF when it's already within limits.
  if (meta.format === 'gif' && isAnimated) {
    const pixels = srcWidth * srcHeight;
    if (pixels > 0 && pixels <= SAFE_MAX_PIXELS && srcWidth <= MAX_EDGE) {
      const buffer = await sharp(inputBuffer, { animated: true }).gif().toBuffer();
      return { buffer, mime: 'image/gif', ext: 'gif', width: srcWidth, height: srcHeight };
    }
    // Too large to keep animated → fall through and flatten to first frame.
  }

  // rotate() with no args bakes in EXIF orientation, then metadata is dropped.
  let pipeline = sharp(inputBuffer, { failOn: 'none' }).rotate();

  if (srcWidth && srcHeight) {
    const pixels = srcWidth * srcHeight;
    let scale = pixels > SAFE_MAX_PIXELS ? Math.sqrt(SAFE_MAX_PIXELS / pixels) : 1;
    const longEdge = Math.max(srcWidth, srcHeight) * scale;
    if (longEdge > MAX_EDGE) scale *= MAX_EDGE / longEdge;
    if (scale < 1) {
      pipeline = pipeline.resize({
        width: Math.max(1, Math.round(srcWidth * scale)),
        height: Math.max(1, Math.round(srcHeight * scale)),
        fit: 'inside',
      });
    }
  }

  let buffer, mime, ext;
  if (meta.hasAlpha) {
    buffer = await pipeline.png({ compressionLevel: 9 }).toBuffer();
    mime = 'image/png';
    ext = 'png';
  } else {
    buffer = await pipeline.jpeg({ quality: 86, mozjpeg: true }).toBuffer();
    mime = 'image/jpeg';
    ext = 'jpg';
  }

  const outMeta = await sharp(buffer).metadata();
  return { buffer, mime, ext, width: outMeta.width, height: outMeta.height };
}

/**
 * Extracts the outermost JSON object/array from raw model output and parses it,
 * repairing the common LLM mistakes (trailing/missing commas, unescaped
 * newlines, single quotes, comments) on the first failure. Returns null if
 * nothing parseable. Prevents "Expected ',' or ']'..." crashes that otherwise
 * drop the SVG infographic path to the diffusion fallback.
 */
function safeJsonParse(text) {
  if (!text) return null;
  let s = String(text);
  // Open models (gpt-oss) often emit a <think>…</think> reasoning block — which
  // can itself contain braces — before the real JSON. Strip it so the outermost
  // {…} match below grabs the actual object, not the reasoning.
  s = s.replace(/<think>[\s\S]*?<\/think>/gi, '');
  // Unwrap a ```json … ``` fence if the model added one despite instructions.
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) s = fenced[1];
  const match = s.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
  const blob = match ? match[0] : s;
  try {
    return JSON.parse(blob);
  } catch {
    try {
      return JSON.parse(jsonrepair(blob));
    } catch {
      return null;
    }
  }
}

function llmText(content) {
  if (typeof content === 'string') return content;
  // LangChain may return content as an array of blocks ({ type, text }) — join
  // the text parts instead of String()-ing to "[object Object]".
  if (Array.isArray(content)) {
    return content.map((b) => (typeof b === 'string' ? b : b?.text ?? '')).join('');
  }
  return String(content ?? '');
}

/**
 * Robustly extracts the trending-topics JSON array from raw model output.
 * Tolerates code fences, leading prose, and malformed/empty responses — never
 * throws (returns [] so the caller can fall back to cache). Fixes the
 * "Unexpected end of JSON input" crash from JSON.parse on a bad/empty string.
 */
function parseTrendingTopics(text) {
  if (!text) return [];
  let candidate = text.trim();

  // Strip code fences if the model wrapped output despite instructions.
  const fenced = candidate.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) candidate = fenced[1].trim();

  // Accept either a bare JSON array or an object that wraps the array.
  const arrMatch = candidate.match(/\[[\s\S]*\]/);
  const objMatch = candidate.match(/\{[\s\S]*\}/);
  const blob = arrMatch ? arrMatch[0] : objMatch ? objMatch[0] : null;
  if (!blob) return [];

  let parsed;
  try {
    parsed = JSON.parse(blob);
  } catch {
    return [];
  }

  // Unwrap { topics: [...] } / { items: [...] } etc. into the array.
  let items = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object'
      ? parsed.topics || parsed.items || parsed.trends || parsed.data || []
      : [];
  if (!Array.isArray(items)) return [];

  // Tolerate key aliases the model sometimes emits instead of title/angle.
  const pickTitle = (t) => t.title ?? t.topic ?? t.headline ?? t.name ?? t.heading;
  const pickAngle = (t) => t.angle ?? t.take ?? t.perspective ?? t.hook ?? t.summary ?? '';

  return items
    .map((t) => {
      if (typeof t === 'string') return t.trim() ? { title: t.trim(), angle: '' } : null;
      if (t && typeof t === 'object') {
        const title = pickTitle(t);
        if (typeof title === 'string' && title.trim()) {
          return { title: String(title).trim(), angle: String(pickAngle(t) ?? '').trim() };
        }
      }
      return null;
    })
    .filter(Boolean)
    .slice(0, 5);
}

// LinkedIn has no native markdown — convert *asterisk* bold markers to Unicode
// sans-serif bold characters so bold actually renders in the LinkedIn feed.
function toBoldUnicode(text) {
  return [...text]
    .map((ch) => {
      const c = ch.charCodeAt(0);
      if (c >= 65 && c <= 90) return String.fromCodePoint(0x1d5d4 + (c - 65)); // A-Z
      if (c >= 97 && c <= 122) return String.fromCodePoint(0x1d5ee + (c - 97)); // a-z
      if (c >= 48 && c <= 57) return String.fromCodePoint(0x1d7ec + (c - 48));  // 0-9
      return ch;
    })
    .join('');
}

// Reverse of toBoldUnicode: turn Unicode sans-serif bold runs back into
// *single-asterisk* markers, so an LLM editing the text sees clean ASCII (and
// can keep the emphasis) instead of confusing astral codepoints.
function boldUnicodeToMarkers(text) {
  let out = '';
  let inBold = false;
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    let ascii = null;
    if (cp >= 0x1d5d4 && cp <= 0x1d5ed) ascii = String.fromCharCode(65 + (cp - 0x1d5d4)); // A-Z
    else if (cp >= 0x1d5ee && cp <= 0x1d607) ascii = String.fromCharCode(97 + (cp - 0x1d5ee)); // a-z
    else if (cp >= 0x1d7ec && cp <= 0x1d7f5) ascii = String.fromCharCode(48 + (cp - 0x1d7ec)); // 0-9
    if (ascii !== null) {
      if (!inBold) { out += '*'; inBold = true; }
      out += ascii;
    } else {
      if (inBold) { out += '*'; inBold = false; }
      out += ch;
    }
  }
  if (inBold) out += '*';
  return out;
}

function applyLinkedInFormatting(text) {
  // Convert markdown bold → Unicode bold. Handle **double** FIRST (models often
  // emit it despite instructions) then *single* so neither slips through as
  // literal asterisks with no bolding.
  let result = text.replace(/\*\*([^*\n]+)\*\*/g, (_, inner) => toBoldUnicode(inner));
  result = result.replace(/\*([^*\n]+)\*/g, (_, inner) => toBoldUnicode(inner));
  // Markdown __bold__ as a fallback some models use.
  result = result.replace(/__([^_\n]+)__/g, (_, inner) => toBoldUnicode(inner));

  // LinkedIn's commentary field does not support Markdown. Backtick characters
  // (used for inline code) cause the API to silently truncate the post at the
  // first backtick. Strip inline code spans first (keep the inner text), then
  // remove any remaining stray backticks.
  result = result.replace(/`([^`\n]+)`/g, '$1'); // `code` → code
  result = result.replace(/`/g, '');              // lone stray backticks

  // LinkedIn's text parser treats ASCII '(' as the start of a special annotation/
  // mention syntax (e.g. @[Name](urn:li:person:...)) and silently truncates the
  // post at the first '(' it cannot parse as a valid annotation.
  // Fix: swap ASCII parens for their visually-identical Unicode fullwidth equivalents
  // （U+FF08） and （U+FF09）. Readers see no difference; LinkedIn's parser does.
  result = result.replace(/\(/g, '（').replace(/\)/g, '）');

  return result;
}

async function tavilySearch(query, maxResults = 5) {
  const tavilyApiKey = process.env.TAVILY_API_KEY;
  if (!tavilyApiKey) {
    throw new Error('[Agent] TAVILY_API_KEY is not defined in environment variables.');
  }

  const response = await axios.post(
    'https://api.tavily.com/search',
    { query, search_depth: 'advanced', max_results: maxResults },
    {
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tavilyApiKey}`,
      },
      timeout: 30000,
    }
  );

  return response.data.results;
}

// One trending fetch per day, shared across all users, persisted in Mongo.
const TRENDING_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
// After an empty/failed fetch, retry in 1h instead of locking a fallback for 24h.
const TRENDING_SOFT_RETRY_MS = 60 * 60 * 1000;

// Evergreen fallback so the topic picker is never empty when web research is
// thin or the model returns nothing parseable. Served (and soft-cached) only on
// failure — a successful fetch always overwrites it.
const FALLBACK_TRENDING = [
  {
    title: 'AI coding agents move into the IDE loop',
    angle: 'Inline agents now edit across files — the bottleneck shifts from writing code to validating machine-written diffs.',
  },
  {
    title: 'Long-context + tools erode naive RAG',
    angle: 'With million-token windows, dumping context and letting the model call tools often beats a brittle retrieval pipeline.',
  },
  {
    title: 'Postgres as the default everything-store',
    angle: 'Queues, vectors, JSON and search via extensions — reaching for a new datastore is now the harder call to justify.',
  },
  {
    title: 'Type-safe RPC over hand-written REST',
    angle: 'End-to-end typed contracts are eroding the case for a separate REST layer in greenfield TypeScript products.',
  },
  {
    title: 'Supply-chain security shifts to the lockfile',
    angle: 'Provenance, SBOMs and pinned hashes are table stakes after another wave of npm/PyPI package compromises.',
  },
];

class AgentService {
  /**
   * Creates a DRAFT post from hand-written content (Prompt Studio) — no research,
   * no AI pipeline, no credit. Content is run through LinkedIn formatting so
   * *markers* render as Unicode bold. Topic is derived from the text if absent.
   */
  static async createManualPost({ linkedinUserId, content, topic, hashtags = [], colorTheme = 'dark_tech', gradientPreset = 'indigo', fontStyle = 'classic', brandHandle = null }) {
    const formatted = applyLinkedInFormatting(String(content).trim());
    const derivedTopic = (topic && topic.trim())
      || formatted.replace(/\s+/g, ' ').trim().slice(0, 80)
      || 'LinkedIn post';
    const cleanTags = (Array.isArray(hashtags) ? hashtags : [])
      .map((t) => String(t).trim())
      .filter(Boolean)
      .map((t) => (t.startsWith('#') ? t : `#${t}`));

    const post = new Post({
      linkedinUserId,
      topic: derivedTopic,
      mode: 'quick',
      source: 'manual',
      content: formatted,
      hashtags: cleanTags,
      colorTheme,
      gradientPreset,
      fontStyle,
      brandHandle: brandHandle || null,
      status: 'DRAFT',
    });
    await post.save();
    console.log(`[Agent] Manual draft created | User: ${linkedinUserId} | Topic: "${derivedTopic}"`);
    return post;
  }

  /**
   * Researches a topic, writes a draft, critiques, then humanizes.
   * Saves the post as DRAFT and returns it WITHOUT publishing.
   * The user reviews/edits the content, then calls publish or schedule.
   */
  static async generateDraft(input) {
    const { linkedinUserId, mode, topic, postType, brief, generateImage = false, colorTheme = 'dark_tech', gradientPreset = 'indigo', fontStyle = 'classic', brandHandle = null, provider, source = 'manual', onProgress = () => {} } = input;
    const aiProvider = resolveProvider(provider);

    const post = new Post({
      linkedinUserId,
      topic,
      mode,
      source,
      postType,
      brief,
      colorTheme,
      gradientPreset,
      fontStyle,
      brandHandle: brandHandle || null,
      status: 'DRAFT',
    });
    await post.save();
    const doneTimer = logger.time('Agent', 'Draft generation');
    console.log(`[Agent] Draft generation started | User: ${linkedinUserId} | Mode: ${mode} | Provider: ${aiProvider} | Topic: "${topic}"`);

    onProgress(8, 'Researching the topic');
    // Step 1: Research
    const searchQuery = brief
      ? `${topic} ${brief} latest technical insights 2026`
      : `${topic} latest technical insights 2026`;

    const results = await tavilySearch(searchQuery);
    const rawResearch = results
      .map((r, i) => `[Source ${i + 1}] ${r.title}\nURL: ${r.url}\n${r.content}`)
      .join('\n\n---\n\n');

    post.rawResearch = rawResearch;
    await post.save();
    console.log(`[Agent] Research complete. ${results.length} sources.`);

    const llm = getLLM({ provider: aiProvider });

    // Open models drift without extra discipline — bolt on the corrective block
    // for the writer/critic/humanizer only when NOT running on Claude.
    const disc = aiProvider === 'claude' ? '' : FREE_MODEL_DISCIPLINE;

    // Track Anthropic spend for this post (Groq/free calls record $0) (sum of every LLM call below + image).
    let postCostUsd = 0;
    let postInputTokens = 0;
    let postOutputTokens = 0;
    const track = async (resp) => {
      const c = await CreditService.recordLangChain(llm.model, resp);
      postCostUsd += c.cost;
      postInputTokens += c.input;
      postOutputTokens += c.output;
    };

    onProgress(40, 'Writing the post');
    const typeHint = getPostTypeDirective(postType);
    const briefHint = brief ? `\n\nAuthor's brief / angle to honor: ${brief}` : '';

    let humanizedRaw;
    if (aiProvider === 'claude') {
      // Claude path: three specialised passes (write → critic → humanize).
      const writerResponse = await llm.invoke([
        new SystemMessage(WRITER_SYSTEM_PROMPT),
        new HumanMessage(
          `Research data on "${topic}":\n\n${rawResearch}${typeHint}${briefHint}\n\nWrite a LinkedIn post based on this research.`
        ),
      ]);
      await track(writerResponse);
      const draft = llmText(writerResponse.content);

      const criticResponse = await llm.invoke([
        new SystemMessage(CRITIC_SYSTEM_PROMPT),
        new HumanMessage(
          `Here is the draft LinkedIn post to audit and polish:\n\n${draft}\n\nOriginal research data for fact-checking:\n\n${rawResearch}`
        ),
      ]);
      await track(criticResponse);
      const polished = llmText(criticResponse.content);

      const humanizerResponse = await llm.invoke([
        new SystemMessage(HUMANIZER_SYSTEM_PROMPT),
        new HumanMessage(`Polish the voice of this post — keep ALL formatting (bullets, bold, blank lines) exactly as-is, only improve naturalness of language:\n\n${polished}`),
      ]);
      await track(humanizerResponse);
      humanizedRaw = llmText(humanizerResponse.content);
    } else {
      // Free path: ONE high-quality combined pass on the strongest free model
      // (gpt-oss-120b). It writes + self-critiques + humanizes at once — better
      // quality than three weak passes, and it fits the free TPM budget.
      // Budget headroom: gpt-oss spends some tokens on hidden reasoning, so give
      // it enough that the actual post is never truncated (still well under TPM).
      const writeLlm = getLLM({ provider: aiProvider, model: modelFor(aiProvider, 'write'), maxTokens: 2400 });
      const writerResponse = await writeLlm.invoke([
        new SystemMessage(COMBINED_WRITER_SYSTEM_PROMPT + disc),
        new HumanMessage(
          `Research data on "${topic}":\n\n${rawResearch}${typeHint}${briefHint}\n\nWrite the finished, publish-ready LinkedIn post (4-5 short paragraphs).`
        ),
      ]);
      const wc = await CreditService.recordLangChain(writeLlm.model, writerResponse);
      postCostUsd += wc.cost; postInputTokens += wc.input; postOutputTokens += wc.output;
      humanizedRaw = llmText(writerResponse.content);
    }
    const finalContent = applyLinkedInFormatting(humanizedRaw);

    // Step 5: Hashtag generator — use raw text so model sees readable ASCII, not Unicode bold chars
    const hashtagResponse = await llm.invoke([
      new SystemMessage(HASHTAG_SYSTEM_PROMPT),
      new HumanMessage(`Generate 5 LinkedIn hashtags for this post:\n\n${humanizedRaw}`),
    ]);
    await track(hashtagResponse);
    let hashtags = [];
    const hashtagText = llmText(hashtagResponse.content).trim();
    console.log('[Agent] Raw hashtag response:', hashtagText);

    // Strategy 1: JSON parse
    try {
      const arrayMatch = hashtagText.match(/\[[\s\S]*\]/);
      if (arrayMatch) {
        const parsed = JSON.parse(arrayMatch[0]);
        hashtags = parsed
          .filter((h) => typeof h === 'string' && h.trim().length > 0)
          .map((h) => {
            const tag = h.trim().toLowerCase().replace(/\s+/g, '');
            return tag.startsWith('#') ? tag : `#${tag}`;
          })
          .slice(0, 5);
      }
    } catch {
      console.warn('[Agent] JSON parse failed, falling back to text scrape.');
    }

    // Strategy 2: scrape #word tokens directly — runs whenever Strategy 1 yields nothing
    if (hashtags.length === 0) {
      const scraped = hashtagText.match(/#[a-zA-Z][a-zA-Z0-9]*/g) ?? [];
      hashtags = scraped.map((t) => t.toLowerCase()).slice(0, 5);
    }

    console.log('[Agent] Parsed hashtags:', hashtags);

    post.content = finalContent;
    post.hashtags = hashtags;
    await post.save();
    console.log(`[Agent] Draft ready (write→critic→humanize→hashtag). Post ID: ${post._id}`);

    onProgress(generateImage ? 72 : 92, generateImage ? 'Generating cover image' : 'Finalizing');
    // Stage 6+7: Image generation — only when the user explicitly opts in.
    if (generateImage && process.env.GOOGLE_DRIVE_CLIENT_ID) {
      try {
        // Pass the whole post (capped) so the infographic content is specific.
        const postExcerpt = finalContent.slice(0, 1400);
        const { imagePrompt, buffer, ext, mimeType, costUsd = 0, inputTokens = 0, outputTokens = 0 } =
          await AgentService.generatePostImage(topic, postExcerpt, colorTheme, brandHandle, aiProvider, gradientPreset, fontStyle);
        postCostUsd += costUsd;
        postInputTokens += inputTokens;
        postOutputTokens += outputTokens;
        const { fileId, viewUrl } = await uploadImage(buffer, `post-${post._id}.${ext}`, mimeType);
        post.imageGoogleDriveId = fileId;
        post.imageGoogleDriveUrl = viewUrl;
        post.imagePrompt = imagePrompt;
        post.includeImage = true;
        await post.save();
        console.log(`[Agent] Image generated (theme: ${colorTheme}) and uploaded to Drive. File: ${fileId}`);
      } catch (err) {
        console.warn(`[Agent] Image generation skipped: ${err.message}`);
      }
    }

    // Persist this post's Anthropic spend + fold one post into the shared ledger.
    post.aiCostUsd = postCostUsd;
    post.aiInputTokens = postInputTokens;
    post.aiOutputTokens = postOutputTokens;
    await post.save();
    await CreditService.incrementPosts(1);
    console.log(
      `[Agent] Post ${post._id} AI cost: $${postCostUsd.toFixed(4)} ` +
        `(${postInputTokens} in / ${postOutputTokens} out tokens).`
    );
    doneTimer(`Draft ready (post ${post._id})`);

    return post;
  }

  /** Publishes an existing DRAFT/SCHEDULED post immediately. Optionally updates content first. */
  static async publishPost(postId, linkedinUserId, content, includeImage) {
    const post = await Post.findOne({ _id: postId, linkedinUserId });
    if (!post) throw new Error('[Agent] Post not found.');

    if (typeof content === 'string' && content.trim()) {
      post.content = content;
    }
    if (!post.content) throw new Error('[Agent] Post has no content to publish.');

    // Allow caller to explicitly override includeImage; otherwise use stored value
    if (typeof includeImage === 'boolean') post.includeImage = includeImage;

    try {
      const imageFileId = post.includeImage && post.imageGoogleDriveId ? post.imageGoogleDriveId : null;
      const { linkedinPostId, imageUrn } = await LinkedInService.publishPost(
        applyLinkedInFormatting(post.content),
        linkedinUserId,
        imageFileId
      );
      post.status = 'PUBLISHED';
      post.linkedinPostId = linkedinPostId;
      if (imageUrn) post.linkedinImageUrn = imageUrn;
      post.publishedAt = new Date();
      post.scheduledAt = undefined;
      post.errorMessage = '';
      await post.save();
      console.log(`[Agent] Post ${post._id} published. LinkedIn ID: ${linkedinPostId}`);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown publish error.';
      post.status = 'FAILED';
      post.errorMessage = message;
      await post.save();
      console.error(`[Agent] Publish failed for ${post._id}: ${message}`);
      throw new Error(message);
    }

    return post;
  }

  /** Schedules a DRAFT post for future publishing. Optionally updates content first. */
  static async schedulePost(postId, linkedinUserId, scheduledAt, content) {
    const post = await Post.findOne({ _id: postId, linkedinUserId });
    if (!post) throw new Error('[Agent] Post not found.');

    if (typeof content === 'string' && content.trim()) {
      post.content = content;
    }
    if (!post.content) throw new Error('[Agent] Post has no content to schedule.');

    post.status = 'SCHEDULED';
    post.scheduledAt = scheduledAt;
    post.errorMessage = '';
    await post.save();
    console.log(`[Agent] Post ${post._id} scheduled for ${scheduledAt.toISOString()}`);
    return post;
  }

  /** Changes the scheduled time of an already-SCHEDULED post. */
  static async reschedulePost(postId, linkedinUserId, scheduledAt) {
    const post = await Post.findOne({ _id: postId, linkedinUserId, status: 'SCHEDULED' });
    if (!post) throw new Error('[Agent] Scheduled post not found.');

    post.scheduledAt = scheduledAt;
    await post.save();
    console.log(`[Agent] Post ${post._id} rescheduled to ${scheduledAt.toISOString()}`);
    return post;
  }

  /** Updates the editable content/topic of a DRAFT or SCHEDULED post. */
  static async updatePost(postId, linkedinUserId, updates) {
    const post = await Post.findOne({ _id: postId, linkedinUserId });
    if (!post) throw new Error('[Agent] Post not found.');
    if (post.status === 'PUBLISHED') throw new Error('[Agent] Cannot edit a published post.');

    if (typeof updates.content === 'string') post.content = updates.content;
    if (typeof updates.topic === 'string') post.topic = updates.topic;
    if (typeof updates.includeImage === 'boolean') post.includeImage = updates.includeImage;
    await post.save();
    return post;
  }

  /** Cancels a SCHEDULED post (marks back to DRAFT). */
  static async cancelSchedule(postId, linkedinUserId) {
    const post = await Post.findOne({ _id: postId, linkedinUserId, status: 'SCHEDULED' });
    if (!post) throw new Error('[Agent] Scheduled post not found.');

    post.status = 'DRAFT';
    post.scheduledAt = undefined;
    await post.save();
    return post;
  }

  /** Permanently deletes a DRAFT or FAILED post. */
  static async deletePost(postId, linkedinUserId) {
    const post = await Post.findOne({ _id: postId, linkedinUserId });
    if (!post) throw new Error('[Agent] Post not found.');
    if (post.status === 'PUBLISHED' || post.status === 'SCHEDULED') {
      throw new Error('[Agent] Cannot delete a published or scheduled post.');
    }
    await Post.deleteOne({ _id: postId });
    console.log(`[Agent] Post ${postId} deleted.`);
  }

  /**
   * Generates a topic-accurate explanatory cover image.
   * Primary path: Claude writes an SVG infographic (real labels, diagram, flow) →
   * rasterized to PNG. This produces accurate, readable, on-topic visuals.
   * Fallback: diffusion model (FLUX/Pollinations) abstract art if SVG fails.
   * Returns { imagePrompt, buffer, ext, mimeType }.
   */
  static async generatePostImage(topic, firstParagraph, colorTheme = 'dark_tech', brandHandle = null, provider, gradientPreset = 'indigo', fontStyle = 'classic') {
    const theme = COLOR_THEMES[colorTheme] || COLOR_THEMES.dark_tech;
    const aiProvider = resolveProvider(provider);

    // Accumulate Anthropic spend across whichever image path(s) run.
    let imgCostUsd = 0;
    let imgInputTokens = 0;
    let imgOutputTokens = 0;

    // cartoon_doodle is a diffusion-only theme: skip SVG and go straight to the
    // image model with the cartoon-scene prompt. All other themes use the crisp
    // SVG path (and fall back to diffusion only if SVG generation fails).
    const useDiffusion = DIFFUSION_THEMES.has(colorTheme);

    // Primary: SVG infographic. Two strategies depending on the model's ability
    // to do absolute layout:
    //   • claude → model writes the full SVG freehand (strong spatial reasoning).
    //   • free   → model writes only structured JSON CONTENT; we render the SVG
    //              in code with fixed positions + text wrapping, so a weaker model
    //              can never produce overlapping/overflowing layouts.
    if (!useDiffusion) try {
      let svg;

      if (aiProvider === 'claude') {
        const cornerHandleLine = brandHandle
          ? `Corner handle: "${brandHandle}"`
          : 'Corner handle: none — omit the brand chip entirely, do not invent one';

        const svgResult = await llmDirect({
          provider: aiProvider,
          model: modelFor(aiProvider, 'svg'),
          system: getSvgInfographicPrompt(colorTheme, gradientPreset, resolveFonts(fontStyle)),
          user: `Topic: ${topic}\n\nFirst paragraph: ${firstParagraph}\n\n${cornerHandleLine}`,
          maxTokens: 8192,
        });
        const svgCost = await CreditService.recordUsage(svgResult.model, svgResult.usage);
        imgCostUsd += svgCost.cost;
        imgInputTokens += svgCost.input;
        imgOutputTokens += svgCost.output;

        const match = svgResult.text.trim().match(/<svg[\s\S]*<\/svg>/i);
        if (!match) throw new Error('Model did not return valid SVG.');
        // Map any out-of-font glyphs in the model's <text> nodes (en-dash, arrows,
        // emoji, …) to safe equivalents so a Claude infographic can't tofu either.
        svg = sanitizeSvgTextNodes(match[0]);
      } else {
        // Free path: model writes structured JSON content (on the strong write
        // model for depth), code renders the layout. Open models (gpt-oss) drift
        // into <think> reasoning / prose and sometimes truncate, so we: hard-pin
        // JSON-only output, give a generous token budget (hidden reasoning eats
        // some), and retry once with a stricter re-ask before giving up to the
        // diffusion fallback. Feed the full post so the cards/flow stay specific.
        // dev_poster needs the richer multi-zone schema (intro/structure/code/
        // comparison/table/checklist) + a bigger token budget to emit it all.
        const isDevPoster = colorTheme === 'dev_poster';
        const jsonSystem =
          (isDevPoster ? DEV_POSTER_CONTENT_SYSTEM_PROMPT : INFOGRAPHIC_CONTENT_SYSTEM_PROMPT) +
          '\n\nYou are running on an open model: output ONLY the JSON object — the FIRST character must be "{" and the LAST character must be "}". No <think>, no reasoning, no preamble, no explanation, no markdown code fences.';
        const jsonMaxTokens = isDevPoster ? 4200 : 2600;
        const jsonUser = `Topic: ${topic}\n\nPost:\n${firstParagraph}`;

        let content = null;
        let lastText = '';
        for (let attempt = 0; attempt < 2 && !content; attempt++) {
          const jsonResult = await llmDirect({
            provider: aiProvider,
            model: modelFor(aiProvider, 'write'),
            system: jsonSystem,
            user:
              attempt === 0
                ? jsonUser
                : `${jsonUser}\n\nYour previous reply was not valid JSON. Return ONLY the JSON object described above — start with "{" and end with "}", nothing else.`,
            maxTokens: jsonMaxTokens,
          });
          const jc = await CreditService.recordUsage(jsonResult.model, jsonResult.usage);
          imgCostUsd += jc.cost;
          imgInputTokens += jc.input;
          imgOutputTokens += jc.output;

          lastText = jsonResult.text || '';
          const parsed = safeJsonParse(lastText);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) content = parsed;
          else console.warn(`[Agent] Infographic JSON parse failed (attempt ${attempt + 1}/2).`);
        }

        if (!content) {
          console.warn(`[Agent] Infographic JSON unparseable. Raw: ${lastText ? lastText.slice(0, 300) : '(empty)'}`);
          throw new Error('Model did not return parseable infographic JSON.');
        }
        if (brandHandle) content.brandHandle = brandHandle;
        svg = buildInfographicSvg(content, colorTheme, gradientPreset, fontStyle);
      }

      // Render at 2x the 1200-wide canvas for crisp, retina-quality text. Runs on
      // a worker thread so the heavy resvg rasterization never blocks the loop.
      const buffer = await renderPool.rasterize(svg, 2400, theme.resvgBackground);

      console.log(`[Agent] SVG infographic rendered (theme: ${theme.name}, provider: ${aiProvider}).`);
      return {
        imagePrompt: svg,
        buffer,
        ext: 'png',
        mimeType: 'image/png',
        costUsd: imgCostUsd,
        inputTokens: imgInputTokens,
        outputTokens: imgOutputTokens,
      };
    } catch (err) {
      console.warn(`[Agent] SVG infographic failed (${err.message}). Falling back to diffusion model.`);
    }

    // Diffusion path: either the chosen cartoon_doodle theme (cartoon scene
    // prompt) or the SVG fallback for any other theme (abstract art prompt).
    const diffusionSystemPrompt = useDiffusion
      ? CARTOON_IMAGE_PROMPT_SYSTEM_PROMPT
      : IMAGE_PROMPT_SYSTEM_PROMPT;
    const llm = getLLM({ provider: aiProvider });
    const promptResponse = await llm.invoke([
      new SystemMessage(diffusionSystemPrompt),
      new HumanMessage(`Topic: ${topic}\n\nFirst paragraph: ${firstParagraph}`),
    ]);
    const promptCost = await CreditService.recordLangChain(llm.model, promptResponse);
    imgCostUsd += promptCost.cost;
    imgInputTokens += promptCost.input;
    imgOutputTokens += promptCost.output;
    const imagePrompt = llmText(promptResponse.content).trim();
    console.log(`[Agent] ${useDiffusion ? 'Cartoon' : 'Abstract'} image prompt: ${imagePrompt}`);

    const { buffer, ext, mimeType } = await generateImage(imagePrompt);
    return {
      imagePrompt,
      buffer,
      ext,
      mimeType,
      costUsd: imgCostUsd,
      inputTokens: imgInputTokens,
      outputTokens: imgOutputTokens,
    };
  }

  /**
   * Attaches a user-uploaded image to a post (the "upload your own" path).
   * Normalizes the bytes for the LinkedIn Images API (allowed format, within the
   * pixel cap, EXIF stripped), uploads to Drive, swaps it onto the post, and
   * best-effort deletes the previously stored image. Returns the new image fields.
   */
  static async attachUploadedImage(postId, linkedinUserId, fileBuffer, originalName = 'upload') {
    const post = await Post.findOne({ _id: postId, linkedinUserId });
    if (!post) throw new Error('Post not found.');

    const { buffer, mime, ext, width, height } = await normalizeImageForLinkedIn(fileBuffer);

    const safeBase =
      String(originalName).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 40) || 'upload';
    const previousFileId = post.imageGoogleDriveId;

    const { fileId, viewUrl } = await uploadImage(
      buffer,
      `post-${post._id}-${Date.now()}-${safeBase}.${ext}`,
      mime
    );

    post.imageGoogleDriveId = fileId;
    post.imageGoogleDriveUrl = viewUrl;
    post.imagePrompt = 'User-uploaded image';
    post.includeImage = true;
    post.brandHandle = null; // an upload isn't tied to a generated SVG theme
    await post.save();

    // Replaced Drive file is now orphaned — clean it up, but never fail on it.
    if (previousFileId && previousFileId !== fileId) {
      deleteImage(previousFileId).catch((e) =>
        console.warn(`[Agent] Old image cleanup failed: ${e.message}`)
      );
    }

    return {
      imageGoogleDriveId: fileId,
      imageGoogleDriveUrl: viewUrl,
      imagePrompt: post.imagePrompt,
      width,
      height,
      mimeType: mime,
    };
  }

  /**
   * AI-researched trending software-engineering topics.
   * Tavily web search → Claude distillation. Fetched at most once per 24h and
   * cached in Mongo, so manual refreshes and server reboots inside the window
   * serve the stored topics (no extra API spend). After 24h the next request
   * refetches and overwrites; on fetch failure the last-known topics are served.
   *
   * Returns { topics, source, fetchedAt } so the UI can tell what it's showing:
   *   - 'live'     → freshly fetched + parsed on this call
   *   - 'cache'    → real topics from a previous fetch inside the 24h window
   *   - 'fallback' → curated evergreen list (a real fetch/parse failed)
   */
  static async getTrendingTopics() {
    const cached = await TrendingCache.findOne({ key: 'singleton' });
    const isFresh =
      cached?.fetchedAt && Date.now() - cached.fetchedAt.getTime() < TRENDING_TTL_MS;
    if (isFresh) {
      return {
        topics: cached.topics,
        source: cached.isFallback ? 'fallback' : 'cache',
        fetchedAt: cached.fetchedAt,
      };
    }

    // Back-dated timestamp: serve now, but re-attempt in ~1h instead of a 24h lock.
    const softRetryAt = new Date(Date.now() - (TRENDING_TTL_MS - TRENDING_SOFT_RETRY_MS));

    try {
      const results = await tavilySearch(
        'trending software engineering topics this week: new framework releases, AI dev tools, architecture, performance, security',
        6
      );
      const rawResearch = (results ?? [])
        .map((r, i) => `[Source ${i + 1}] ${r.title}\nURL: ${r.url}\n${r.content}`)
        .join('\n\n---\n\n');

      const llm = getLLM({});
      const response = await llm.invoke([
        new SystemMessage(TRENDING_SYSTEM_PROMPT),
        new HumanMessage(`Web research:\n\n${rawResearch}\n\nReturn the 5 trending topics as strict JSON.`),
      ]);
      await CreditService.recordLangChain(llm.model, response);

      const rawText = llmText(response.content).trim();
      const topics = parseTrendingTopics(rawText);

      if (topics.length === 0) {
        // Not a crash and not a credit problem — the API call succeeded but the
        // output wasn't parseable (usually thin web research → the model, told
        // not to invent, returns prose or []). Log what it actually said, serve
        // a fallback so the UI isn't empty, and retry in ~1h (not a 24h lock).
        console.warn(
          `[Agent] Trending parse empty (tavily results: ${results?.length ?? 0}). ` +
            `Model output: ${rawText ? rawText.slice(0, 300) : '(empty)'}`
        );
        // Keep real (non-fallback) cached topics if we have them — stale-but-real
        // beats evergreen. Otherwise fall back to the curated list.
        const hasRealCache = cached?.topics?.length && !cached.isFallback;
        const topicsOut = hasRealCache ? cached.topics : FALLBACK_TRENDING;
        await TrendingCache.updateOne(
          { key: 'singleton' },
          { $set: { topics: topicsOut, fetchedAt: softRetryAt, isFallback: !hasRealCache } },
          { upsert: true }
        );
        return {
          topics: topicsOut,
          source: hasRealCache ? 'cache' : 'fallback',
          fetchedAt: hasRealCache ? cached.fetchedAt : softRetryAt,
        };
      }

      await TrendingCache.updateOne(
        { key: 'singleton' },
        { $set: { topics, fetchedAt: new Date(), isFallback: false } },
        { upsert: true }
      );
      console.log(`[Agent] Trending topics refreshed (${topics.length}).`);
      return { topics, source: 'live', fetchedAt: new Date() };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      console.error(`[Agent] Trending fetch failed: ${message}`);
      // Serve last-known topics (even if stale), else curated fallback — never empty.
      if (cached?.topics?.length) {
        return {
          topics: cached.topics,
          source: cached.isFallback ? 'fallback' : 'cache',
          fetchedAt: cached.fetchedAt ?? softRetryAt,
        };
      }
      return { topics: FALLBACK_TRENDING, source: 'fallback', fetchedAt: softRetryAt };
    }
  }

  /**
   * F7 image A/B variants: generate N candidate cover images WITHOUT committing
   * any of them to the post. Each candidate is uploaded to Drive; the caller picks
   * one and commits via setPostImage. Spend is tracked on the post immediately.
   * Returns { variants: [{ imageGoogleDriveId, imageGoogleDriveUrl, imagePrompt }], ... }.
   */
  static async generateImageVariants(postId, linkedinUserId, opts = {}) {
    const { count = 3, themes, colorTheme, gradientPreset, fontStyle, brandHandle, provider, onProgress = () => {} } = opts;
    const post = await Post.findOne({ _id: postId, linkedinUserId });
    if (!post) throw new Error('[Agent] Post not found.');
    if (!post.content) throw new Error('[Agent] Post has no content to generate an image for.');

    const firstParagraph = post.content.slice(0, 1400);
    const bh = brandHandle !== undefined ? brandHandle : (post.brandHandle || null);
    // Font pairing is uniform across variants (theme is what varies); fall back to
    // the post's saved style so re-rolls keep the same typography.
    const font = fontStyle || post.fontStyle || 'classic';

    // Build the list of (theme, gradient) jobs. Two modes:
    //  - DISTINCT THEMES: caller passes `themes: [{colorTheme, gradientPreset}]`
    //    → one variant per theme (genuinely different looks, fixes the
    //    "all variants look the same" problem).
    //  - SAME THEME ×N: no themes array → `count` variants of one theme
    //    (still vary via LLM temperature on the SVG/diffusion pass).
    let jobs;
    if (Array.isArray(themes) && themes.length > 0) {
      jobs = themes.slice(0, 3).map((t) => ({
        colorTheme: t.colorTheme || post.colorTheme || 'dark_tech',
        gradientPreset: t.gradientPreset || gradientPreset || post.gradientPreset || 'indigo',
      }));
    } else {
      const theme = colorTheme || post.colorTheme || 'dark_tech';
      const gp = gradientPreset || post.gradientPreset || 'indigo';
      const n = Math.max(1, Math.min(3, Number(count) || 1));
      jobs = Array.from({ length: n }, () => ({ colorTheme: theme, gradientPreset: gp }));
    }

    const variants = [];
    let totalCost = 0, totalIn = 0, totalOut = 0;
    for (let i = 0; i < jobs.length; i++) {
      const job = jobs[i];
      onProgress(Math.round((i / jobs.length) * 100), `Rendering cover ${i + 1} of ${jobs.length}`);
      const { imagePrompt, buffer, ext, mimeType, costUsd = 0, inputTokens = 0, outputTokens = 0 } =
        await AgentService.generatePostImage(post.topic, firstParagraph, job.colorTheme, bh, provider, job.gradientPreset, font);
      const { fileId, viewUrl } = await uploadImage(buffer, `post-${post._id}-var${i}-${Date.now()}.${ext}`, mimeType);
      variants.push({
        imageGoogleDriveId: fileId,
        imageGoogleDriveUrl: viewUrl,
        imagePrompt,
        colorTheme: job.colorTheme,
        gradientPreset: job.gradientPreset,
      });
      totalCost += costUsd; totalIn += inputTokens; totalOut += outputTokens;
    }

    // Only track spend + brand handle here; theme is set on commit (could be mixed).
    post.aiCostUsd = (post.aiCostUsd || 0) + totalCost;
    post.aiInputTokens = (post.aiInputTokens || 0) + totalIn;
    post.aiOutputTokens = (post.aiOutputTokens || 0) + totalOut;
    post.brandHandle = bh;
    post.fontStyle = font;
    await post.save();
    console.log(`[Agent] Generated ${variants.length} image variant(s) for post ${post._id}.`);
    return { variants, brandHandle: bh };
  }

  /** F7: commit a previously-generated image variant as the post's cover image. */
  static async setPostImage(postId, linkedinUserId, fileId, viewUrl, colorTheme, gradientPreset) {
    const post = await Post.findOne({ _id: postId, linkedinUserId });
    if (!post) throw new Error('[Agent] Post not found.');
    if (!fileId) throw new Error('[Agent] No image fileId provided.');
    post.imageGoogleDriveId = fileId;
    if (viewUrl) post.imageGoogleDriveUrl = viewUrl;
    // Persist the chosen variant's theme so regenerate/preview stay consistent.
    if (colorTheme) post.colorTheme = colorTheme;
    if (gradientPreset) post.gradientPreset = gradientPreset;
    post.includeImage = true;
    await post.save();
    return {
      imageGoogleDriveId: post.imageGoogleDriveId,
      imageGoogleDriveUrl: post.imageGoogleDriveUrl,
      colorTheme: post.colorTheme,
      gradientPreset: post.gradientPreset,
    };
  }

  /**
   * Generates N scroll-stopping opening lines ("hooks") for a topic.
   * Returns a de-duplicated array of plain-text hooks (no numbering/quotes).
   */
  static async generateHooks({ topic, postType, provider, count = 8 }) {
    const aiProvider = resolveProvider(provider);
    const llm = getLLM({ provider: aiProvider, temperature: 0.9 });

    const system =
      'You are a world-class LinkedIn hook writer. A "hook" is the first 1-2 lines ' +
      'of a post that stops the scroll. Rules: concrete and curiosity-driven, no ' +
      'hashtags, no emojis unless truly natural, no quotation marks, vary the angle ' +
      '(contrarian, data, story, question, bold claim). Output ONLY the hooks, one ' +
      'per line, with NO numbering, bullets, or commentary.';
    const user =
      `Topic: ${topic}` +
      (postType ? `\nPreferred style: ${postType}` : '') +
      `\n\nWrite ${count} distinct hooks, one per line.`;

    const resp = await llm.invoke([new SystemMessage(system), new HumanMessage(user)]);
    await CreditService.recordLangChain(llm.model, resp);

    const raw = llmText(resp.content);
    const hooks = raw
      .split('\n')
      .map((l) =>
        l
          .replace(/^\s*(?:\d+[.)]|[-*•])\s*/, '') // strip "1.", "-", "*", "•"
          .replace(/^["“'`]+|["”'`]+$/g, '') // strip wrapping quotes
          .trim()
      )
      .filter((l) => l.length >= 8)
      .filter((l, i, arr) => arr.indexOf(l) === i)
      .slice(0, count);

    return hooks;
  }

  /**
   * Rewrites a snippet of post text per a named action (shorten, punch_up,
   * add_cta, fix_grammar, expand, professional, casual). Returns plain text.
   */
  static async transformText({ text, action, provider }) {
    const aiProvider = resolveProvider(provider);
    const llm = getLLM({ provider: aiProvider, temperature: 0.6 });

    const INSTRUCTIONS = {
      shorten: 'Rewrite the text to be noticeably more concise without losing meaning or the author voice.',
      expand: 'Expand the text with one or two concrete, specific supporting sentences. Keep it tight.',
      punch_up: 'Rewrite to be more engaging and punchy for LinkedIn — stronger hook, tighter lines, more rhythm.',
      add_cta: 'Keep the text as-is, then append a single natural call-to-action or question on a new line that invites comments.',
      fix_grammar: 'Fix only grammar, spelling and punctuation. Do NOT change meaning, tone, wording choices or structure.',
      professional: 'Rewrite in a polished, credible, professional tone. Keep it human, not stiff.',
      casual: 'Rewrite in a warmer, casual, conversational tone.',
    };
    const instruction = INSTRUCTIONS[action] || INSTRUCTIONS.punch_up;

    // 'format' IMPOSES structure on raw pasted text (the others preserve it).
    const system =
      action === 'format'
        ? 'You are a LinkedIn writing assistant. The input is raw, unformatted post text. ' +
          'REFORMAT it for maximum impact and scannability WITHOUT inventing new facts or ' +
          'changing the meaning. Rules: open with a single strong one-line hook that stands ' +
          'alone; break the body into short paragraphs of 1-3 sentences each, separated by ' +
          'blank lines (never one dense block); bold the single most important term in each ' +
          'paragraph using *single asterisks* (e.g. *rate limiting*); tighten weak/filler ' +
          'phrasing so every line earns its place; end with one crisp takeaway or question on ' +
          'its own line. No hashtags, no emojis, no backticks. Output ONLY the reformatted ' +
          'text — no preamble, no explanations, no quotation marks, no markdown code fences.'
        : `You are a LinkedIn writing assistant. ${instruction} ` +
          'PRESERVE FORMATTING: keep the blank lines between paragraphs, keep paragraphs ' +
          'short (1-3 sentences each — never merge into one long block), and keep the ' +
          'important term in each paragraph bold using *single asterisks* (e.g. *p99 latency*). ' +
          'Keep any emphasis that already exists. No hashtags, no emojis, no backticks. ' +
          'Output ONLY the rewritten text — no preamble, no explanations, no quotation ' +
          'marks around it, no markdown code fences.';

    // Feed the model clean ASCII with *markers* (not astral bold chars) so it can
    // see and preserve the emphasis, then re-render it to Unicode bold below.
    const input = boldUnicodeToMarkers(text);
    const resp = await llm.invoke([new SystemMessage(system), new HumanMessage(input)]);
    await CreditService.recordLangChain(llm.model, resp);

    let out = llmText(resp.content).trim();
    // Defensively strip wrapping fences/quotes the model may add.
    out = out.replace(/^```[a-z]*\s*([\s\S]*?)\s*```$/i, '$1').trim();
    out = out.replace(/^["“']+|["”']+$/g, '').trim();
    // Re-apply LinkedIn formatting so *markers* become Unicode bold again.
    return applyLinkedInFormatting(out);
  }

  /**
   * Plans cohesive visuals for an already-written image carousel deck in ONE LLM
   * call: a shared deck category (eyebrow) + per-slide { icon, bullets, stat }.
   * The slide TEXT is untouched — this only enriches it for the slide renderer.
   * Defensive: on any failure returns empty plan ({} per slide) so the renderer
   * falls back to deriving bullets from each slide body — the deck still renders.
   * Returns { eyebrow, slidesPlan, cost, input, output }.
   */
  static async planCarouselVisuals(topic, slides, provider) {
    const aiProvider = resolveProvider(provider);
    try {
      const list = slides
        .map((s, i) => `Slide ${i + 1} title: ${s.title}\nSlide ${i + 1} body: ${s.body}`)
        .join('\n\n');
      const res = await llmDirect({
        provider: aiProvider,
        model: modelFor(aiProvider, 'write'),
        system: CAROUSEL_VISUAL_DECK_PROMPT,
        user: `Topic: ${topic}\n\n${list}\n\nReturn the JSON for exactly ${slides.length} slides.`,
        maxTokens: 1500,
      });
      const credit = await CreditService.recordUsage(res.model, res.usage);
      const parsed = safeJsonParse(res.text);
      const slidesPlan = parsed && Array.isArray(parsed.slides) ? parsed.slides : [];
      console.log(`[Carousel] Visual plan ready (${slidesPlan.length} slides, provider: ${aiProvider}).`);
      return {
        eyebrow: (parsed && parsed.eyebrow) || topic,
        slidesPlan,
        cost: credit.cost,
        input: credit.input,
        output: credit.output,
      };
    } catch (e) {
      console.warn(`[Carousel] Visual plan failed (${e.message}). Rendering from slide text.`);
      return { eyebrow: topic, slidesPlan: [], cost: 0, input: 0, output: 0 };
    }
  }

  /**
   * Generates a multi-slide carousel: a short caption + N slides ({title, body}).
   * Saves a DRAFT post with postFormat='carousel' and returns it. Does not publish.
   */
  static async generateCarousel(input) {
    const {
      linkedinUserId,
      topic,
      brief,
      slideCount = 6,
      provider,
      colorTheme = 'dark_tech',
      gradientPreset = 'indigo',
      meshLayout = 'corners',
      fontStyle = 'classic',
      brandHandle = null,
      brandHandleType = 'account',
      source = 'manual',
      slideStyle = 'text',
      captionLength = 'short',
      onProgress = () => {},
    } = input;
    const aiProvider = resolveProvider(provider);
    // Image slides cost one image generation each, so cap them tighter than text.
    const maxSlides = slideStyle === 'image' ? 8 : 10;
    const n = Math.max(3, Math.min(maxSlides, Number(slideCount) || 6));

    const carouselTimer = logger.time('Carousel', 'Carousel generation');
    onProgress(10, 'Researching the topic');
    // Light research so slides are concrete, not generic.
    let research = '';
    try {
      const results = await tavilySearch(
        brief ? `${topic} ${brief} key facts 2026` : `${topic} key facts 2026`,
        4
      );
      research = (results || [])
        .map((r, i) => `[Source ${i + 1}] ${r.title}\n${r.content}`)
        .join('\n\n---\n\n');
    } catch (e) {
      console.warn(`[Carousel] Research skipped: ${e.message}`);
    }

    onProgress(40, 'Writing the slides');
    const llm = getLLM({ provider: aiProvider, model: modelFor(aiProvider, 'write'), maxTokens: 2000 });
    const system =
      'You are a world-class LinkedIn carousel ghostwriter for a senior software-engineering audience. You produce swipeable document carousels that stop the scroll and read like a sharp practitioner who has shipped the thing — never generic, never marketing.\n\n' +
      'Return STRICT JSON only, no prose, no code fences, shaped EXACTLY: ' +
      '{"caption": string, "slides": [{"title": string, "body": string}]}.\n\n' +
      `STRUCTURE — exactly ${n} slides:\n` +
      '- Slide 1 (HOOK): title is a scroll-stopping promise or sharp claim (a number, a mistake, a contrarian take). body = ONE punchy line that sets up the swipe. NOT a definition.\n' +
      '- Middle slides: each teaches ONE concrete idea. title ≤ 6 words (the idea, not "Point 2"). body ≤ 220 chars — a specific, technical, falsifiable insight (name the real mechanism/tool/number), then the consequence. No fluff sentence that is true of any topic.\n' +
      '- Last slide (PAYOFF): title = the one takeaway to remember. body = a precise question or CTA that invites comments (never "What do you think?").\n\n' +
      'QUALITY BAR:\n' +
      '- Every slide carries a specific detail from the research — prefer the exact term ("covering index", "p99", "INCR + TTL") over the vague one ("performance", "a counter").\n' +
      '- Slides build on each other in order — a real progression, not 6 disconnected facts.\n' +
      '- No buzzwords (game-changer, leverage, unlock, seamless, robust, powerful). No emojis. No hashtags. No markdown. No backticks. Invent no numbers.\n\n' +
      (captionLength === 'standard'
        ? 'CAPTION: the post text that sits above the document — 3-4 short paragraphs (1-3 sentences each), close to a normal LinkedIn post but a touch shorter: the hook, then the context and the why-it-matters, then a line that earns the swipe into the document. Reads as a complete standalone post, not a teaser. No hashtags.'
        : captionLength === 'detailed'
        ? 'CAPTION: the post text that sits above the document — 4-6 short lines across 2 small paragraphs: the hook, plus one extra line of concrete context (the why-it-matters or the specific stakes) that earns the swipe. Still tight, NOT a full article. No hashtags.'
        : 'CAPTION: the post text (2-4 short lines) that sits above the document — a hook that earns the swipe. No hashtags.');
    // Open models drift into prose/reasoning — hard-pin JSON-only output.
    const sys =
      aiProvider === 'claude'
        ? system
        : system + '\n\nYou are running on an open model: output ONLY the JSON object — first character "{", last character "}". No reasoning, no <think>, no preamble, no code fences.';
    const user =
      `Topic: ${topic}` +
      (brief ? `\nAngle/brief: ${brief}` : '') +
      (research ? `\n\nResearch:\n${research}` : '') +
      `\n\nWrite the carousel as strict JSON with exactly ${n} slides.`;

    const resp = await llm.invoke([new SystemMessage(sys), new HumanMessage(user)]);
    const credit = await CreditService.recordLangChain(llm.model, resp);

    const raw = llmText(resp.content);
    const parsed = safeJsonParse(raw);
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('[Carousel] Could not parse carousel JSON.');
    }

    const slides = (Array.isArray(parsed.slides) ? parsed.slides : [])
      .map((s) => ({
        title: String(s.title ?? '').trim().slice(0, 80),
        body: String(s.body ?? '').trim().slice(0, 280),
      }))
      .filter((s) => s.title || s.body)
      .slice(0, n);
    if (slides.length === 0) throw new Error('[Carousel] No slides generated.');

    const caption = String(parsed.caption ?? '').trim() || topic;

    // Hashtags — generate a tight set and append to the caption so the document
    // post surfaces in hashtag feeds (slide content stays hashtag-free).
    let hashtags = [];
    try {
      const tagResp = await llm.invoke([
        new SystemMessage(HASHTAG_SYSTEM_PROMPT),
        new HumanMessage(`Generate 5 LinkedIn hashtags for a carousel titled "${topic}":\n\n${caption}`),
      ]);
      await CreditService.recordLangChain(llm.model, tagResp);
      const tagText = llmText(tagResp.content).trim();
      const arrayMatch = tagText.match(/\[[\s\S]*\]/);
      if (arrayMatch) {
        hashtags = JSON.parse(arrayMatch[0])
          .filter((h) => typeof h === 'string' && h.trim())
          .map((h) => {
            const t = h.trim().toLowerCase().replace(/\s+/g, '');
            return t.startsWith('#') ? t : `#${t}`;
          })
          .slice(0, 5);
      }
      if (hashtags.length === 0) {
        hashtags = (tagText.match(/#[a-zA-Z][a-zA-Z0-9]*/g) ?? []).map((t) => t.toLowerCase()).slice(0, 5);
      }
    } catch (e) {
      console.warn(`[Carousel] Hashtag generation skipped: ${e.message}`);
    }
    const captionWithTags = hashtags.length ? `${caption}\n\n${hashtags.join(' ')}` : caption;

    let imgCost = 0;
    let imgIn = 0;
    let imgOut = 0;

    // Image style: render the WHOLE deck as one cohesive set of designed slides.
    // One LLM call plans per-slide visuals (icon, scannable bullets, optional
    // stat) + a shared deck category; a code renderer draws every slide in the
    // SAME design system (shared palette, accent bar, slide counter, progress
    // bar, cover→content→cta flow) so the deck reads as a single document — not
    // N independent posters (the old per-slide cover-infographic approach).
    onProgress(slideStyle === 'image' ? 70 : 92, slideStyle === 'image' ? 'Rendering slide images' : 'Finalizing');
    if (slideStyle === 'image' && process.env.GOOGLE_DRIVE_CLIENT_ID) {
      const plan = await AgentService.planCarouselVisuals(topic, slides, aiProvider);
      imgCost += plan.cost;
      imgIn += plan.input;
      imgOut += plan.output;

      const failedSlides = [];
      for (let i = 0; i < slides.length; i++) {
        const s = slides[i];
        const sp = plan.slidesPlan[i] || {};
        const kind = i === 0 ? 'cover' : i === slides.length - 1 ? 'cta' : 'content';
        try {
          const svg = buildCarouselSlideSvg(
            {
              title: s.title,
              body: s.body,
              kind,
              eyebrow: plan.eyebrow,
              icon: sp.icon,
              bullets: Array.isArray(sp.bullets) ? sp.bullets : [],
              stat: sp.stat || null,
            },
            { colorTheme, gradientPreset, meshLayout, fontStyle, brandHandle, brandHandleType, index: i, total: slides.length }
          );
          // Render the 1080² SVG at 2x for crisp, retina-quality slide images
          // (on a worker thread so it doesn't block the event loop).
          const buffer = await renderPool.rasterize(svg, 2160);
          const { fileId, viewUrl } = await uploadImage(
            buffer,
            `carousel-slide-${i + 1}-${Date.now()}.png`,
            'image/png'
          );
          s.imageFileId = fileId;
          s.imageUrl = viewUrl;
        } catch (err) {
          console.warn(`[Carousel] Slide ${i + 1} render/upload failed: ${err.message}`);
          failedSlides.push(i + 1);
        }
      }
      // Fail LOUD rather than save a deck missing slides (silent partial output).
      // The whole job is marked failed with a clear, retryable message.
      if (failedSlides.length > 0) {
        throw new Error(
          `Could not render ${failedSlides.length} of ${slides.length} slide image(s) (slides ${failedSlides.join(', ')}) — ` +
            'likely a temporary Google Drive/network issue. Please try again.'
        );
      }
    }

    const post = new Post({
      linkedinUserId,
      topic,
      mode: 'quick',
      source,
      postFormat: 'carousel',
      slideStyle,
      brief,
      colorTheme,
      gradientPreset,
      meshLayout,
      fontStyle,
      brandHandle: brandHandle || null,
      content: applyLinkedInFormatting(captionWithTags),
      hashtags,
      slides,
      documentTitle: topic.slice(0, 100),
      status: 'DRAFT',
      aiCostUsd: credit.cost + imgCost,
      aiInputTokens: credit.input + imgIn,
      aiOutputTokens: credit.output + imgOut,
    });
    await post.save();
    await CreditService.incrementPosts(1);
    console.log(`[Carousel] Draft ready (${slides.length} ${slideStyle} slides). Post ID: ${post._id}`);
    carouselTimer(`Carousel ready (post ${post._id})`);
    return post;
  }

  /**
   * Merges caller-edited caption/slides into a carousel post (slide images are
   * preserved by index so editing text never drops a generated image). Mutates
   * and returns the post; throws if it ends up with no slides.
   */
  static applyCarouselEdits(post, caption, slides) {
    if (post.postFormat !== 'carousel') throw new Error('[Agent] Post is not a carousel.');
    if (typeof caption === 'string' && caption.trim()) post.content = caption;
    if (Array.isArray(slides) && slides.length > 0) {
      post.slides = slides
        .map((s, i) => ({
          title: String(s.title ?? '').trim().slice(0, 80),
          body: String(s.body ?? '').trim().slice(0, 280),
          imageFileId: post.slides?.[i]?.imageFileId ?? null,
          imageUrl: post.slides?.[i]?.imageUrl ?? null,
        }))
        .filter((s) => s.title || s.body || s.imageFileId);
    }
    if (!post.slides || post.slides.length === 0) {
      throw new Error('[Agent] Carousel has no slides.');
    }
    return post;
  }

  /** Renders a carousel post's slides to a document PDF buffer (image or text). */
  static async renderCarouselToPdf(post) {
    if (post.slideStyle === 'image') {
      const withImages = post.slides.filter((s) => s.imageFileId);
      if (withImages.length === 0) {
        throw new Error('Image carousel has no generated slide images.');
      }
      const buffers = [];
      for (const s of withImages) {
        const { buffer } = await downloadImage(s.imageFileId);
        buffers.push(buffer);
      }
      return renderPool.imageCarouselPdf(buffers);
    }

    // Text slides: render each through the SAME designed slide system as image
    // slides (cover → content → cta flow, left accent bar, slide counter,
    // progress segments, big watermark number, per-theme styling) and rasterize
    // to PNG pages. So a "text" carousel looks fully designed — not a plain block
    // of text — with NO extra LLM plan and NO Drive upload (cheap, local render).
    // Falls back to the simple pdfkit layout only if SVG rasterization fails.
    try {
      const total = post.slides.length;
      // Rotate icons so consecutive content slides don't all share one glyph.
      const ICON_POOL = ['bolt', 'layers', 'gear', 'graph', 'network', 'filter', 'check', 'rocket'];
      const svgs = post.slides.map((s, i) => {
        const kind = i === 0 ? 'cover' : i === total - 1 ? 'cta' : 'content';
        return buildCarouselSlideSvg(
          {
            title: s.title,
            body: s.body,
            kind,
            eyebrow: post.documentTitle || post.topic,
            icon: ICON_POOL[i % ICON_POOL.length],
          },
          {
            colorTheme: post.colorTheme,
            gradientPreset: post.gradientPreset,
            meshLayout: post.meshLayout,
            fontStyle: post.fontStyle,
            brandHandle: post.brandHandle,
            brandHandleType: post.brandHandleType,
            index: i,
            total,
          }
        );
      });
      // Rasterize all slides in PARALLEL across the worker pool (off the main
      // thread), then build the document PDF on a worker too.
      const buffers = await Promise.all(svgs.map((svg) => renderPool.rasterize(svg, 2160)));
      return renderPool.imageCarouselPdf(buffers);
    } catch (err) {
      console.warn(`[Agent] Designed text-slide render failed (${err.message}); using simple layout.`);
      return renderPool.textCarouselPdf(
        post.slides.map((s) => ({ title: s.title, body: s.body })),
        { colorTheme: post.colorTheme, brandHandle: post.brandHandle }
      );
    }
  }

  /** Renders a carousel post to PDF and publishes it as a LinkedIn document. */
  static async publishCarouselPost(post, linkedinUserId) {
    const pdf = await AgentService.renderCarouselToPdf(post);
    const { linkedinPostId, documentUrn } = await LinkedInService.publishDocumentPost(
      applyLinkedInFormatting(post.content || post.topic),
      linkedinUserId,
      pdf,
      post.documentTitle || post.topic
    );
    post.status = 'PUBLISHED';
    post.linkedinPostId = linkedinPostId;
    post.linkedinDocumentUrn = documentUrn;
    post.publishedAt = new Date();
    post.scheduledAt = undefined;
    post.errorMessage = '';
    await post.save();
    console.log(`[Agent] Carousel ${post._id} published. LinkedIn ID: ${linkedinPostId}`);
    return post;
  }

  /**
   * Publishes a carousel draft: renders the slides to a PDF and posts it as a
   * LinkedIn document. Optionally updates caption/slides first.
   */
  static async publishCarousel(postId, linkedinUserId, caption, slides) {
    const post = await Post.findOne({ _id: postId, linkedinUserId });
    if (!post) throw new Error('[Agent] Post not found.');
    AgentService.applyCarouselEdits(post, caption, slides);

    try {
      return await AgentService.publishCarouselPost(post, linkedinUserId);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown publish error.';
      post.status = 'FAILED';
      post.errorMessage = message;
      await post.save();
      console.error(`[Agent] Carousel publish failed for ${post._id}: ${message}`);
      throw new Error(message);
    }
  }

  /** Schedules a carousel draft for future publishing. Optionally edits caption/slides first. */
  static async scheduleCarousel(postId, linkedinUserId, scheduledAt, caption, slides) {
    const post = await Post.findOne({ _id: postId, linkedinUserId });
    if (!post) throw new Error('[Agent] Post not found.');
    AgentService.applyCarouselEdits(post, caption, slides);

    post.status = 'SCHEDULED';
    post.scheduledAt = scheduledAt;
    post.errorMessage = '';
    await post.save();
    console.log(`[Agent] Carousel ${post._id} scheduled for ${scheduledAt.toISOString()}`);
    return post;
  }

  /**
   * Full autonomous pipeline for cron: generate draft then publish immediately.
   * Used by the GitHub Actions cron route.
   */
  static async runPipeline(topic, linkedinUserId, scheduledAt, provider) {
    const post = await AgentService.generateDraft({ linkedinUserId, mode: 'cron', topic, provider });

    if (scheduledAt) {
      return AgentService.schedulePost(String(post._id), linkedinUserId, scheduledAt);
    }

    try {
      return await AgentService.publishPost(String(post._id), linkedinUserId);
    } catch {
      // publishPost already marked FAILED + logged; return the latest doc
      return await Post.findById(post._id);
    }
  }
}

module.exports = { applyLinkedInFormatting, AgentService };
