const { Post } = require('../models/Post');
const { LinkedInService } = require('./linkedin.service');
const { applyLinkedInFormatting, AgentService } = require('./agent.service');
const { AutopilotService } = require('./autopilot.service');

const TICK_MS = 60 * 1000; // every minute

/** Publishes any posts whose scheduled time has arrived. */
async function publishDuePosts() {
  const now = new Date();
  const duePosts = await Post.find({ status: 'SCHEDULED', scheduledAt: { $lte: now } });
  if (duePosts.length === 0) return;

  console.log(`[Scheduler] Found ${duePosts.length} post(s) due for publishing.`);

  for (const post of duePosts) {
    try {
      // Carousels publish as a rendered document PDF, not a plain text post.
      if (post.postFormat === 'carousel') {
        await AgentService.publishCarouselPost(post, post.linkedinUserId);
        console.log(`[Scheduler] Published carousel ${post._id} for user ${post.linkedinUserId}.`);
        continue;
      }
      const imageFileId = post.includeImage && post.imageGoogleDriveId ? post.imageGoogleDriveId : null;
      const { linkedinPostId, imageUrn } = await LinkedInService.publishPost(
        applyLinkedInFormatting(post.content),
        post.linkedinUserId,
        imageFileId
      );
      post.status = 'PUBLISHED';
      post.linkedinPostId = linkedinPostId;
      if (imageUrn) post.linkedinImageUrn = imageUrn;
      await post.save();
      console.log(`[Scheduler] Published post ${post._id} for user ${post.linkedinUserId}.`);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      console.error(`[Scheduler] Failed to publish post ${post._id}: ${message}`);
      post.status = 'FAILED';
      post.errorMessage = message;
      await post.save();
    }
  }
}

/**
 * Starts the per-minute scheduler.
 *
 * Uses a plain setInterval rather than node-cron: image/carousel rendering is
 * synchronous and CPU-heavy (resvg/sharp/pdfkit), which can briefly block the
 * event loop. node-cron's background timer flags that as a "missed execution"
 * warning, which is just noise here — a delayed tick is harmless because both
 * paths catch up (due posts use scheduledAt <= now; autopilot uses a 0-15min
 * window). setInterval simply fires the next tick whenever the loop is free.
 *
 * A guard skips a tick while the previous one is still running so heavy renders
 * never pile up overlapping publish runs.
 */
function startScheduler() {
  let running = false;

  const tick = async () => {
    // Autopilot generation runs independently of due-post publishing so a failure
    // in one never blocks the other. runDue claims each config's daily slot before
    // generating, so calling it every minute can never double-fire.
    AutopilotService.runDue().catch((err) =>
      console.error(`[Scheduler] Autopilot tick error: ${err.message}`)
    );

    if (running) return; // a previous publish run is still in flight — skip.
    running = true;
    try {
      await publishDuePosts();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      console.error(`[Scheduler] Tick error: ${message}`);
    } finally {
      running = false;
    }
  };

  const handle = setInterval(tick, TICK_MS);
  console.log('[Scheduler] Post scheduler started (runs every minute).');
  return handle;
}

module.exports = { startScheduler };
