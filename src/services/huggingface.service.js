const axios = require('axios');

const HF_ROUTER_URL = 'https://router.huggingface.co/hf-inference/models/black-forest-labs/FLUX.1-schnell';
const POLLINATIONS_URL = 'https://image.pollinations.ai/prompt';

async function generateImageHF(prompt, retrying = false) {
  const token = process.env.HF_API_TOKEN;
  if (!token) throw new Error('[HF] HF_API_TOKEN not set.');

  const response = await axios.post(
    HF_ROUTER_URL,
    { inputs: prompt, parameters: { num_inference_steps: 4, width: 1200, height: 627 } },
    {
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'image/png',
      },
      responseType: 'arraybuffer',
      timeout: 120000,
      validateStatus: null,
    }
  );

  if (response.status === 503 && !retrying) {
    const wait = parseInt(response.headers['retry-after'] || '25', 10);
    console.log(`[HF] Model loading. Retrying in ${wait}s...`);
    await new Promise((r) => setTimeout(r, wait * 1000));
    return generateImageHF(prompt, true);
  }

  if (response.status !== 200) {
    const text = Buffer.from(response.data).toString('utf-8');
    throw new Error(`[HF] Error ${response.status}: ${text}`);
  }

  return { buffer: Buffer.from(response.data), ext: 'png', mimeType: 'image/png' };
}

async function generateImagePollinations(prompt) {
  // Free, no API key, runs FLUX internally
  const url = `${POLLINATIONS_URL}/${encodeURIComponent(prompt)}?width=1200&height=627&nologo=true&model=flux&seed=${Date.now()}`;

  const response = await axios.get(url, {
    responseType: 'arraybuffer',
    timeout: 120000,
    validateStatus: null,
  });

  if (response.status !== 200) {
    throw new Error(`[Pollinations] Error ${response.status}`);
  }

  return { buffer: Buffer.from(response.data), ext: 'jpg', mimeType: 'image/jpeg' };
}

async function generateImage(prompt) {
  if (process.env.HF_API_TOKEN) {
    try {
      console.log('[HF] Generating via HF router...');
      return await generateImageHF(prompt);
    } catch (err) {
      console.warn(`[HF] Failed (${err.message}), falling back to Pollinations...`);
    }
  }

  console.log('[Pollinations] Generating image...');
  return await generateImagePollinations(prompt);
}

module.exports = { generateImage };
