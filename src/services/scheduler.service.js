const cron = require('node-cron');
const { Post } = require('../models/Post');
const { LinkedInService } = require('./linkedin.service');
const { applyLinkedInFormatting, AgentService } = require('./agent.service');
const { AutopilotService } = require('./autopilot.service');

function startScheduler() {
  // Runs every minute
  cron.schedule('* * * * *', async () => {
    // Autopilot generation runs independently of due-post publishing so a failure
    // in one never blocks the other.
    AutopilotService.runDue().catch((err) =>
      console.error(`[Scheduler] Autopilot tick error: ${err.message}`)
    );

    try {
      const now = new Date();
      const duePosts = await Post.find({
        status: 'SCHEDULED',
        scheduledAt: { $lte: now },
      });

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
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      console.error(`[Scheduler] Cron tick error: ${message}`);
    }
  });

  console.log('[Scheduler] Post scheduler started (runs every minute).');
}

module.exports = { startScheduler };
