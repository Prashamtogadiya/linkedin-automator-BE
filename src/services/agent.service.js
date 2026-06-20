const axios = require('axios');
const { SystemMessage, HumanMessage } = require('@langchain/core/messages');
const { Post } = require('../models/Post');
const { getAnthropicLLM } = require('../config/anthropic');
const { Resvg } = require('@resvg/resvg-js');
const {
  WRITER_SYSTEM_PROMPT,
  CRITIC_SYSTEM_PROMPT,
  HUMANIZER_SYSTEM_PROMPT,
  HASHTAG_SYSTEM_PROMPT,
  TRENDING_SYSTEM_PROMPT,
  IMAGE_PROMPT_SYSTEM_PROMPT,
  COLOR_THEMES,
  getSvgInfographicPrompt,
} = require('../constants/systemPrompts');
const { LinkedInService } = require('./linkedin.service');
const { generateImage } = require('./huggingface.service');
const { uploadImage } = require('./googleDrive.service');

function llmText(content) {
  return typeof content === 'string' ? content : String(content);
}

/**
 * Calls the Anthropic Messages API directly (bypassing LangChain) so we have
 * full control over the request body. LangChain's ChatAnthropic injects a
 * `top_p: -1` sentinel that newer models (Opus 4.8, Sonnet 4.6) reject with a
 * 400 — calling the REST API ourselves avoids that and unlocks Opus 4.8.
 * No sampling params are sent (Opus 4.7+/Fable reject them).
 */
async function anthropicDirect({ model, system, user, maxTokens = 8192 }) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error('[Anthropic] ANTHROPIC_API_KEY is not defined.');

  const response = await axios.post(
    'https://api.anthropic.com/v1/messages',
    {
      model,
      max_tokens: maxTokens,
      system,
      messages: [{ role: 'user', content: user }],
    },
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
  return blocks.map((b) => (b.type === 'text' ? b.text : '')).join('');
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

// In-memory cache for trending topics
let trendingCache = null;
const TRENDING_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours — one fetch per day, shared across all users

class AgentService {
  /**
   * Researches a topic, writes a draft, critiques, then humanizes.
   * Saves the post as DRAFT and returns it WITHOUT publishing.
   * The user reviews/edits the content, then calls publish or schedule.
   */
  static async generateDraft(input) {
    const { linkedinUserId, mode, topic, postType, brief, generateImage = false, colorTheme = 'dark_tech', brandHandle = null } = input;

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
    console.log(`[Agent] Draft generation started | User: ${linkedinUserId} | Mode: ${mode} | Topic: "${topic}"`);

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

    const llm = getAnthropicLLM();

    // Step 2: Writer
    const typeHint = postType ? `\n\nDesired post style: ${postType}.` : '';
    const briefHint = brief ? `\n\nAuthor's brief / angle to honor: ${brief}` : '';

    const writerResponse = await llm.invoke([
      new SystemMessage(WRITER_SYSTEM_PROMPT),
      new HumanMessage(
        `Research data on "${topic}":\n\n${rawResearch}${typeHint}${briefHint}\n\nWrite a LinkedIn post based on this research.`
      ),
    ]);
    const draft = llmText(writerResponse.content);

    // Step 3: Critic
    const criticResponse = await llm.invoke([
      new SystemMessage(CRITIC_SYSTEM_PROMPT),
      new HumanMessage(
        `Here is the draft LinkedIn post to audit and polish:\n\n${draft}\n\nOriginal research data for fact-checking:\n\n${rawResearch}`
      ),
    ]);
    const polished = llmText(criticResponse.content);

    // Step 4: Humanizer
    const humanizerResponse = await llm.invoke([
      new SystemMessage(HUMANIZER_SYSTEM_PROMPT),
      new HumanMessage(`Polish the voice of this post — keep ALL formatting (bullets, bold, blank lines) exactly as-is, only improve naturalness of language:\n\n${polished}`),
    ]);
    const humanizedRaw = llmText(humanizerResponse.content);
    const finalContent = applyLinkedInFormatting(humanizedRaw);

    // Step 5: Hashtag generator — use raw text so model sees readable ASCII, not Unicode bold chars
    const hashtagResponse = await llm.invoke([
      new SystemMessage(HASHTAG_SYSTEM_PROMPT),
      new HumanMessage(`Generate 5 LinkedIn hashtags for this post:\n\n${humanizedRaw}`),
    ]);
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
        const firstParagraph = finalContent.split('\n\n')[0] ?? finalContent.slice(0, 300);
        const { imagePrompt, buffer, ext, mimeType } = await AgentService.generatePostImage(topic, firstParagraph, colorTheme, brandHandle);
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
  static async generatePostImage(topic, firstParagraph, colorTheme = 'dark_tech', brandHandle = null) {
    const theme = COLOR_THEMES[colorTheme] || COLOR_THEMES.dark_tech;

    // Primary: rich SVG infographic — needs a large output budget and a bit more
    // creativity, so use a dedicated high-token LLM instance.
    try {
      // Opus 4.8 = strongest design/layout reasoning → best infographics.
      // Called via direct REST (not LangChain) to avoid the top_p sentinel 400.
      const cornerHandleLine = brandHandle
        ? `Corner handle: "${brandHandle}"`
        : 'Corner handle: none — omit the brand chip entirely, do not invent one';

      let svg = (
        await anthropicDirect({
          model: 'claude-opus-4-8',
          system: getSvgInfographicPrompt(colorTheme),
          user: `Topic: ${topic}\n\nFirst paragraph: ${firstParagraph}\n\n${cornerHandleLine}`,
          maxTokens: 8192,
        })
      ).trim();

      // Strip accidental code fences / leading prose; keep only the <svg>...</svg>
      const match = svg.match(/<svg[\s\S]*<\/svg>/i);
      if (!match) throw new Error('Model did not return valid SVG.');
      svg = match[0];

      // Render at 2x the 1200-wide canvas for crisp, retina-quality text.
      // Use theme's background color for any transparent pixel areas.
      const resvg = new Resvg(svg, {
        fitTo: { mode: 'width', value: 2400 },
        background: theme.resvgBackground,
      });
      const pngData = resvg.render();
      const buffer = pngData.asPng();

      console.log(`[Agent] SVG infographic rendered (theme: ${theme.name}).`);
      return { imagePrompt: svg, buffer, ext: 'png', mimeType: 'image/png' };
    } catch (err) {
      console.warn(`[Agent] SVG infographic failed (${err.message}). Falling back to diffusion model.`);
    }

    // Fallback: abstract diffusion art
    const llm = getAnthropicLLM();
    const promptResponse = await llm.invoke([
      new SystemMessage(IMAGE_PROMPT_SYSTEM_PROMPT),
      new HumanMessage(`Topic: ${topic}\n\nFirst paragraph: ${firstParagraph}`),
    ]);
    const imagePrompt = llmText(promptResponse.content).trim();
    console.log(`[Agent] Image prompt: ${imagePrompt}`);

    const { buffer, ext, mimeType } = await generateImage(imagePrompt);
    return { imagePrompt, buffer, ext, mimeType };
  }

  /**
   * AI-researched trending software-engineering topics.
   * Tavily web search + Gemini distillation. Cached for 6h.
   */
  static async getTrendingTopics(force = false) {
    if (!force && trendingCache && Date.now() - trendingCache.fetchedAt < TRENDING_TTL_MS) {
      return trendingCache.topics;
    }

    try {
      const results = await tavilySearch(
        'trending software engineering topics this week: new framework releases, AI dev tools, architecture, performance, security',
        6
      );
      const rawResearch = results
        .map((r, i) => `[Source ${i + 1}] ${r.title}\nURL: ${r.url}\n${r.content}`)
        .join('\n\n---\n\n');

      const llm = getAnthropicLLM();
      const response = await llm.invoke([
        new SystemMessage(TRENDING_SYSTEM_PROMPT),
        new HumanMessage(`Web research:\n\n${rawResearch}\n\nReturn the 5 trending topics as strict JSON.`),
      ]);

      const text = llmText(response.content).trim();
      // Strip accidental code fences if the model added any
      const jsonStr = text.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
      const parsed = JSON.parse(jsonStr);

      const topics = parsed
        .filter((t) => t && typeof t.title === 'string')
        .slice(0, 5)
        .map((t) => ({ title: String(t.title), angle: String(t.angle ?? '') }));

      trendingCache = { topics, fetchedAt: Date.now() };
      console.log(`[Agent] Trending topics refreshed (${topics.length}).`);
      return topics;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      console.error(`[Agent] Trending fetch failed: ${message}`);
      if (trendingCache) return trendingCache.topics; // serve stale on error
      return [];
    }
  }

  /**
   * Full autonomous pipeline for cron: generate draft then publish immediately.
   * Used by the GitHub Actions cron route.
   */
  static async runPipeline(topic, linkedinUserId, scheduledAt) {
    const post = await AgentService.generateDraft({ linkedinUserId, mode: 'cron', topic });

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
