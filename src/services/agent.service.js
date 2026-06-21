const axios = require('axios');
const sharp = require('sharp');
const { SystemMessage, HumanMessage } = require('@langchain/core/messages');
const { Post } = require('../models/Post');
const { TrendingCache } = require('../models/TrendingCache');
const { getLLM, llmDirect, resolveProvider, modelFor } = require('../config/llm');
const { Resvg } = require('@resvg/resvg-js');
const {
  FREE_MODEL_DISCIPLINE,
  COMBINED_WRITER_SYSTEM_PROMPT,
  INFOGRAPHIC_CONTENT_SYSTEM_PROMPT,
  WRITER_SYSTEM_PROMPT,
  CRITIC_SYSTEM_PROMPT,
  HUMANIZER_SYSTEM_PROMPT,
  HASHTAG_SYSTEM_PROMPT,
  TRENDING_SYSTEM_PROMPT,
  IMAGE_PROMPT_SYSTEM_PROMPT,
  CARTOON_IMAGE_PROMPT_SYSTEM_PROMPT,
  COLOR_THEMES,
  getSvgInfographicPrompt,
} = require('../constants/systemPrompts');
const { LinkedInService } = require('./linkedin.service');
const { generateImage } = require('./huggingface.service');
const { buildInfographicSvg } = require('./infographic.service');
const { uploadImage, deleteImage } = require('./googleDrive.service');
const CreditService = require('./credit.service');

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

function applyLinkedInFormatting(text) {
  // Convert *inline bold* → Unicode bold (skip lone * used as bullet markers)
  let result = text.replace(/\*([^*\n]+)\*/g, (_, inner) => toBoldUnicode(inner));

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
   * Researches a topic, writes a draft, critiques, then humanizes.
   * Saves the post as DRAFT and returns it WITHOUT publishing.
   * The user reviews/edits the content, then calls publish or schedule.
   */
  static async generateDraft(input) {
    const { linkedinUserId, mode, topic, postType, brief, generateImage = false, colorTheme = 'dark_tech', brandHandle = null, provider } = input;
    const aiProvider = resolveProvider(provider);

    const post = new Post({
      linkedinUserId,
      topic,
      mode,
      postType,
      brief,
      colorTheme,
      brandHandle: brandHandle || null,
      status: 'DRAFT',
    });
    await post.save();
    console.log(`[Agent] Draft generation started | User: ${linkedinUserId} | Mode: ${mode} | Provider: ${aiProvider} | Topic: "${topic}"`);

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

    const typeHint = postType ? `\n\nDesired post style: ${postType}.` : '';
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

    // Stage 6+7: Image generation — only when the user explicitly opts in.
    if (generateImage && process.env.GOOGLE_DRIVE_CLIENT_ID) {
      try {
        // Pass the whole post (capped) so the infographic content is specific.
        const postExcerpt = finalContent.slice(0, 1400);
        const { imagePrompt, buffer, ext, mimeType, costUsd = 0, inputTokens = 0, outputTokens = 0 } =
          await AgentService.generatePostImage(topic, postExcerpt, colorTheme, brandHandle, aiProvider);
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
  static async generatePostImage(topic, firstParagraph, colorTheme = 'dark_tech', brandHandle = null, provider) {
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
          system: getSvgInfographicPrompt(colorTheme),
          user: `Topic: ${topic}\n\nFirst paragraph: ${firstParagraph}\n\n${cornerHandleLine}`,
          maxTokens: 8192,
        });
        const svgCost = await CreditService.recordUsage(svgResult.model, svgResult.usage);
        imgCostUsd += svgCost.cost;
        imgInputTokens += svgCost.input;
        imgOutputTokens += svgCost.output;

        const match = svgResult.text.trim().match(/<svg[\s\S]*<\/svg>/i);
        if (!match) throw new Error('Model did not return valid SVG.');
        svg = match[0];
      } else {
        // Free path: model writes structured JSON content (on the strong write
        // model for depth), code renders the layout. Feed it the full post so the
        // cards/flow are specific, not generic.
        const jsonResult = await llmDirect({
          provider: aiProvider,
          model: modelFor(aiProvider, 'write'),
          system: INFOGRAPHIC_CONTENT_SYSTEM_PROMPT,
          user: `Topic: ${topic}\n\nPost:\n${firstParagraph}`,
          maxTokens: 1200,
        });
        const jc = await CreditService.recordUsage(jsonResult.model, jsonResult.usage);
        imgCostUsd += jc.cost;
        imgInputTokens += jc.input;
        imgOutputTokens += jc.output;

        const blob = jsonResult.text.match(/\{[\s\S]*\}/);
        if (!blob) throw new Error('Model did not return infographic JSON.');
        const content = JSON.parse(blob[0]);
        if (brandHandle) content.brandHandle = brandHandle;
        svg = buildInfographicSvg(content, colorTheme);
      }

      // Render at 2x the 1200-wide canvas for crisp, retina-quality text.
      const resvg = new Resvg(svg, {
        fitTo: { mode: 'width', value: 2400 },
        background: theme.resvgBackground,
      });
      const buffer = resvg.render().asPng();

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
