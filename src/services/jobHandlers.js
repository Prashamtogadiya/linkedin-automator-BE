// F6 — registers the job handlers with the queue. Kept separate from
// jobQueue.service.js so that module never has to require AgentService (avoids a
// circular dependency). Required once at server startup.
const { AgentService } = require('./agent.service');
const { registerHandler } = require('./jobQueue.service');

registerHandler('generateDraft', async (payload, ctx) => {
  const post = await AgentService.generateDraft({ ...payload, onProgress: ctx.onProgress });
  return post.toObject();
});

registerHandler('generateCarousel', async (payload, ctx) => {
  const post = await AgentService.generateCarousel({ ...payload, onProgress: ctx.onProgress });
  return post.toObject();
});

registerHandler('imageVariants', async (payload, ctx) => {
  const { postId, linkedinUserId, opts } = payload;
  return await AgentService.generateImageVariants(postId, linkedinUserId, { ...opts, onProgress: ctx.onProgress });
});

module.exports = {};
