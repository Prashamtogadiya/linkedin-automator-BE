# AI Image Generation Feature

> Add AI-generated images to LinkedIn posts using Hugging Face's free API.

---

## Table of Contents

1. [Why Add Images?](#1-why-add-images)
2. [Choosing a Free API](#2-choosing-a-free-api)
3. [Hugging Face Setup (Step-by-Step)](#3-hugging-face-setup-step-by-step)
4. [FLUX.1-schnell Model](#4-flux1-schnell-model)
5. [How It Fits in the Pipeline](#5-how-it-fits-in-the-pipeline)
6. [LinkedIn Image Upload API](#6-linkedin-image-upload-api)
7. [Image Prompt Engineering](#7-image-prompt-engineering)
8. [Implementation Plan](#8-implementation-plan)
9. [Troubleshooting](#9-troubleshooting)
10. [Upgrade Path (Paid APIs)](#10-upgrade-path-paid-apis)
11. [Config Reference](#11-config-reference)

---

## 1. Why Add Images?

LinkedIn algorithm stats (2024):
- Posts with images get **2-3× more impressions** than text-only
- Native image posts outperform link-preview posts by ~40%
- First impression is visual — posts with images get clicked on in the feed

The key challenge: AI-generated images for LinkedIn need to look **professional**, not like fantasy art or photorealistic faces. Clean, abstract, conceptual images work best.

---

## 2. Choosing a Free API

Here is every free (or free-credit) image generation API compared:

| API | Cost | Credit Card? | Model Quality | Speed | Rate Limit |
|-----|------|-------------|---------------|-------|------------|
| **Hugging Face** | **Free forever** | ❌ Not needed | FLUX.1-schnell (excellent) | 10-20s | ~1 req/20s |
| Together AI | $5 free credit | ✅ Required | FLUX.1-schnell | ~3s | None |
| Replicate | $5 free credit | ✅ Required | Many models | ~5-10s | None |
| Stability AI (DreamStudio) | 25 free credits | ✅ Required | SDXL | ~5s | None |
| Ideogram | 10 free/day | ✅ Required | Ideogram v2 | ~5s | 10/day |
| Fal.ai | $5 free credit | ✅ Required | FLUX.1-schnell | ~2s | None |

### Recommendation: Hugging Face Inference API

**Why:**
- Zero cost, no credit card, no expiry
- Access to FLUX.1-schnell — the best freely available model right now
- Simple REST API, returns binary image directly
- Same API you'll use for Together AI if you upgrade (just change the endpoint)

**Limitation:** Rate limited to ~1 request per 20 seconds on free tier. For a personal tool where you generate a few posts per day, this is irrelevant. You won't hit it.

---

## 3. Hugging Face Setup (Step-by-Step)

**Step 1:** Go to [huggingface.co](https://huggingface.co) and create a free account

**Step 2:** Click your profile picture → Settings

**Step 3:** Left sidebar → Access Tokens

**Step 4:** Click "New token"

**Step 5:** Configure:
- Name: `linkedin-automator`
- Role: **Read** (minimum required for inference)
- Click "Generate a token"

**Step 6:** Copy the token (starts with `hf_`)

**Step 7:** Add to your `.env`:
```env
HF_API_TOKEN=hf_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```

**That's it.** No billing info, no verification. The token is free forever.

---

## 4. FLUX.1-schnell Model

**Model ID:** `black-forest-labs/FLUX.1-schnell`

**What is FLUX?**
FLUX is a family of image generation models by Black Forest Labs (the team that originally built Stable Diffusion). FLUX.1-schnell is the fast variant — schnell means "fast" in German.

**Why FLUX.1-schnell over Stable Diffusion XL?**
- Better prompt adherence: describes what you ask for more accurately
- Better composition: objects placed logically in the frame
- Faster: 4 inference steps vs 20+ for SDXL (same quality)
- Released under Apache 2.0 — truly open

**Quality at 4 steps:**
FLUX.1-schnell uses a "rectified flow" architecture that converges faster. At 4 steps it produces images comparable to SDXL at 20 steps. This is what makes it practical for free tier (less compute = less wait time).

**Image size:** Default 1024×1024 pixels. LinkedIn recommends 1200×627 for post images (landscape). You can request different sizes:
```json
{
  "inputs": "your prompt",
  "parameters": {
    "num_inference_steps": 4,
    "width": 1200,
    "height": 627
  }
}
```

---

## 5. How It Fits in the Pipeline

Current pipeline (5 stages):
```
Research → Writer → Critic → Humanizer → Hashtags
```

New pipeline (7 stages):
```
Research → Writer → Critic → Humanizer → Hashtags → Image Prompt → Image Generation
```

### Stage 6: Image Prompt Generator (Claude)

Claude reads the post topic and first paragraph, generates an optimized image prompt.

**Why a dedicated stage instead of using the topic directly?**

The topic might be "Rust's ownership model explained" — a terrible image prompt. Claude converts this to:
> "Abstract visualization of memory ownership: floating boxes with ownership arrows, clean white background, modern tech illustration style, no text"

This is a much better FLUX prompt — specific, visual, no text (LinkedIn images with text look amateurish).

### Stage 7: Image Generator (Hugging Face)

Takes the image prompt from Stage 6, calls FLUX.1-schnell, gets back a PNG buffer.

**Storage:**
- Image stored as base64 in `Post.imageBase64` field in MongoDB
- Base64 PNG of a 1200×627 image is ~2-3MB — acceptable for a post document
- Alternative: store to S3/Cloudflare R2 and store URL, but that adds complexity

### Human Verification Step

After generation, the PostReviewEditor shows:
1. Generated image (rendered from base64)
2. "Regenerate Image" button (calls backend to generate a new one)
3. "Include Image" toggle (default: on)
4. "Skip Image" option

The human decides whether the image fits before publishing. AI generates, human approves.

---

## 6. LinkedIn Image Upload API

LinkedIn requires images to be uploaded BEFORE creating the post. It's a 3-step process.

### Step 1: Register Upload

```http
POST https://api.linkedin.com/rest/images?action=initializeUpload
Authorization: Bearer {access_token}
LinkedIn-Version: 202605
X-Restli-Protocol-Version: 2.0.0
Content-Type: application/json

{
  "initializeUploadRequest": {
    "owner": "urn:li:person:{linkedinUserId}"
  }
}
```

**Response:**
```json
{
  "value": {
    "uploadUrl": "https://www.linkedin.com/dms-uploads/...",
    "image": "urn:li:image:C5522AQH..."
  }
}
```

Save both `uploadUrl` and `image` (the URN).

### Step 2: Upload the Binary

```http
PUT {uploadUrl from step 1}
Content-Type: application/octet-stream

[raw PNG bytes]
```

No auth header needed on this step — the URL is pre-signed.

### Step 3: Create Post with Image

```json
{
  "author": "urn:li:person:{linkedinUserId}",
  "lifecycleState": "PUBLISHED",
  "visibility": "PUBLIC",
  "commentary": "{post text}\n\n#hashtag1 #hashtag2",
  "content": {
    "media": {
      "id": "urn:li:image:C5522AQH..."
    }
  },
  "distribution": {
    "feedDistribution": "MAIN_FEED",
    "targetEntities": [],
    "thirdPartyDistributionChannels": []
  }
}
```

Note: when a post has an image, the `content.media.id` field replaces the text-only format. The commentary (text) still appears above the image.

**Does our existing OAuth scope cover this?**
Yes. `w_member_social` scope covers both text posts and media posts. No additional scope needed.

---

## 7. Image Prompt Engineering

The quality of the generated image depends almost entirely on the prompt. Here are the principles for generating good LinkedIn cover images.

### What Works for LinkedIn

**Abstract and conceptual:**
```
Abstract representation of distributed systems: interconnected nodes with glowing edges, 
dark blue gradient background, minimal design, tech aesthetic
```

**Clean tech illustration style:**
```
Clean flat illustration of a code review process: two monitors facing each other with 
code snippets, geometric shapes, blue and white color palette, professional style
```

**Symbolic / metaphorical:**
```
Minimalist visualization of data flowing through a pipeline: floating geometric shapes 
connected by smooth lines, gradient colors from purple to blue, no text, modern art style
```

### What Doesn't Work

- Realistic human faces (uncanny valley, also LinkedIn is professional)
- Text in the image (hard to read, looks bad at small sizes)
- Overly literal interpretations ("a programmer sitting at a desk")
- Dark/grungy aesthetics (LinkedIn is professional context)
- Clipart/cartoon style (looks cheap)

### System Prompt for Image Prompt Generator

```
You generate image prompts for LinkedIn post cover images.
The image will be generated by FLUX.1-schnell (a Stable Diffusion model).

Rules:
- NO text, words, letters, numbers in the image
- Professional, clean aesthetic appropriate for LinkedIn
- Abstract, conceptual, or symbolic — not literal
- Colors: modern tech palette (blues, purples, teals, whites, dark gradients)
- Style: "flat design", "tech illustration", "minimal", "modern abstract"
- No human faces, no realistic people
- End prompt with: "no text, no words, professional, clean background"
- Output: single paragraph, under 80 words

Input: the post topic and first paragraph
Output: image generation prompt (no explanation, just the prompt)
```

### Examples

**Topic:** Rust ownership model
**Post first line:** "Most memory bugs come from unclear ownership."

**Generated prompt:**
> Abstract visualization of ownership and memory: colorful geometric blocks with clear boundaries and arrows showing transfer of control, modern tech illustration style, blue and teal palette, clean white background, no text no words professional clean background

---

**Topic:** Microservices vs monolith
**Post first line:** "The monolith gets blamed too quickly."

**Generated prompt:**
> Split visualization: left side shows a single unified crystal structure (monolith), right side shows multiple smaller floating crystals (microservices), connected by dotted lines, gradient purple to blue background, minimal flat design aesthetic, no text no words professional clean background

---

## 8. Implementation Plan

### New Files

**`linkb/src/services/huggingface.service.js`**
```javascript
const HF_API_URL = 'https://api-inference.huggingface.co/models/black-forest-labs/FLUX.1-schnell';

async function generateImage(prompt) {
  const response = await fetch(HF_API_URL, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${process.env.HF_API_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      inputs: prompt,
      parameters: {
        num_inference_steps: 4,
        width: 1200,
        height: 627,
      }
    })
  });

  if (response.status === 503) {
    // Model loading — wait and retry
    throw new Error('MODEL_LOADING');
  }
  if (!response.ok) {
    throw new Error(`HF API error: ${response.status} ${await response.text()}`);
  }

  const buffer = await response.arrayBuffer();
  return Buffer.from(buffer); // PNG buffer
}

module.exports = { generateImage };
```

### Modified Files

**`linkb/src/constants/systemPrompts.js`** — Add `IMAGE_PROMPT_SYSTEM_PROMPT`

**`linkb/src/services/agent.service.js`** — Add two functions:
1. `generateImagePrompt(topic, postFirstParagraph)` — calls Claude with IMAGE_PROMPT_SYSTEM_PROMPT
2. `generatePostImage(topic, content)` — calls Claude then Hugging Face, returns base64 string

**`linkb/src/services/linkedin.service.js`** — Add:
1. `uploadImage(imageBuffer, linkedinUserId, accessToken)` — 2-step LinkedIn upload, returns imageUrn
2. Modify `publishPost()` — accept optional `imageBase64`, call `uploadImage` if present

**`linkb/src/models/Post.js`** — Add fields:
```javascript
imageBase64: { type: String, default: null },
imagePrompt: { type: String, default: null },
includeImage: { type: Boolean, default: false },
linkedinImageUrn: { type: String, default: null },
```

**`linkb/src/controllers/agent.controller.js`** — Add handler for `POST /:postId/regenerate-image`

**`linkb/src/routes/agent.routes.js`** — Add route: `router.post('/:postId/regenerate-image', ...)`

**`linkf/src/components/generate/PostReviewEditor.tsx`** — Show image preview, Regenerate/Skip buttons

**`linkf/src/lib/api.ts`** — Add `regenerateImage(postId: string)` function

**`linkf/src/hooks/usePosts.ts`** — Add `regenerateImage(postId)` mutation

### Schema for the new API endpoint

**`POST /api/agent/:postId/regenerate-image`**
- Auth: JWT + LinkedIn
- Response: `{imageBase64: string, imagePrompt: string}`
- Re-runs Stages 6+7 on the existing post

---

## 9. Troubleshooting

### "Model is currently loading" (503)

**Cause:** Hugging Face free tier "cold starts" unused models. If nobody has called this model in ~10 minutes, it's unloaded.

**Fix:** Retry after 20-30 seconds. The model loads within that window.
```javascript
// In huggingface.service.js
if (response.status === 503) {
  await new Promise(resolve => setTimeout(resolve, 25000));
  return generateImage(prompt); // Retry once
}
```

**Alternative:** Request model warmup (not available on free tier — only paid Inference Endpoints).

### "Rate limit exceeded" (429)

**Cause:** Sending requests faster than ~1 per 20 seconds on free tier.

**Fix:** The app generates one post at a time — this shouldn't happen. If it does, add a delay between requests.

### Image looks wrong / doesn't match prompt

**Cause:** Prompt too abstract, too literal, or includes banned concepts.

**Fix:**
1. Use the "Regenerate Image" button to get a new generation from the same prompt
2. Check the `imagePrompt` field in the Post document — if it's a bad prompt, adjust the IMAGE_PROMPT_SYSTEM_PROMPT
3. Add style modifiers: "flat design", "tech illustration", "minimal" help a lot

### Image upload to LinkedIn fails

**Cause:** Usually the access token expired before/during upload.

**Fix:** The token refresh logic in `linkedin.service.js` should handle this automatically. If it fails:
1. User should disconnect and reconnect LinkedIn
2. Check `Token.updatedAt` — if old, OAuth tokens may have expired (LinkedIn tokens last 60 days)

### Post publishes as text-only even though `includeImage` is true

**Cause:** `imageBase64` field is null (image generation failed silently).

**Fix:** Add a check before publish:
```javascript
if (post.includeImage && !post.imageBase64) {
  throw new Error('Image was marked for inclusion but was not generated. Regenerate the image or skip it.');
}
```

---

## 10. Upgrade Path (Paid APIs)

When Hugging Face free tier isn't enough (higher volume, faster generation):

### Together AI (Recommended upgrade)

**Why Together AI:**
- Same FLUX.1-schnell model
- ~3 second generation (vs 10-20s on HF free)
- $5 free credit (~1,666 images) then $0.003/image
- Simple API swap — just change URL and auth header

```javascript
// Change in huggingface.service.js:
const API_URL = 'https://api.together.xyz/v1/images/generations';

const response = await fetch(API_URL, {
  method: 'POST',
  headers: {
    'Authorization': `Bearer ${process.env.TOGETHER_API_KEY}`,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    model: 'black-forest-labs/FLUX.1-schnell-Free', // free variant
    prompt: prompt,
    width: 1200,
    height: 627,
    steps: 4,
    n: 1,
    response_format: 'b64_json'
  })
});
const data = await response.json();
const imageBase64 = data.data[0].b64_json;
return Buffer.from(imageBase64, 'base64');
```

Sign up at: [api.together.ai](https://api.together.ai)
Add `TOGETHER_API_KEY=...` to `.env`

### Fal.ai (Fastest option)

- ~2 second generation
- $5 free credit then ~$0.002/image
- Supports LoRA fine-tuning (custom style models)

### Replicate

- Widest model selection (hundreds of models)
- $5 free credit, credit card required
- Good for experimenting with different models

---

## 11. Config Reference

### New Environment Variable

```env
# Add to linkb/.env
HF_API_TOKEN=hf_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```

Get it from: huggingface.co → Settings → Access Tokens

**Optional (if upgrading to Together AI):**
```env
TOGETHER_API_KEY=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```

### Feature Flags (not implemented yet, but useful to add)

```env
# Enable/disable image generation globally
ENABLE_IMAGE_GENERATION=true

# Fallback model if FLUX fails
HF_FALLBACK_MODEL=stabilityai/stable-diffusion-xl-base-1.0
```

---

## Summary

| What | Detail |
|------|--------|
| Free API | Hugging Face Inference API |
| Model | FLUX.1-schnell (black-forest-labs) |
| Cost | Free, no credit card |
| Image size | 1200×627 (LinkedIn recommended) |
| Generation time | 10-20s (free tier) |
| LinkedIn API | 2-step: initializeUpload → PUT binary → post with media.id |
| OAuth scope needed | `w_member_social` (already have it) |
| Storage | base64 in Post.imageBase64 MongoDB field |
| Human review | PostReviewEditor shows image, user approves/skips/regenerates |
| New env var | `HF_API_TOKEN` |
| Upgrade path | Together AI ($0.003/image, same model, 5× faster) |

---

*This document covers the image generation feature as planned in June 2025. Implementation begins when user gives the go-ahead.*
