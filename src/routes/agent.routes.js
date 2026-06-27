const { Router } = require('express');
const {
  getTrending,
  generate,
  createManual,
  publish,
  schedule,
  reschedule,
  updatePost,
  cancelScheduledPost,
  deletePost,
  getHistory,
  getQueue,
  cronTrigger,
  regenerateImage,
  uploadPostImage,
  serveImage,
  aiHooks,
  aiTransform,
  getAutopilot,
  updateAutopilot,
  getAutopilotPending,
  generateCarousel,
  publishCarousel,
  scheduleCarousel,
  downloadCarouselPdf,
  imageVariants,
  setImage,
  syncAnalytics,
  getBestTimes,
  getJobStatus,
} = require('../controllers/agent.controller');
const { requireAuth, requireLinkedIn } = require('../middleware/auth');
const { uploadSingleImage } = require('../middleware/upload');

const router = Router();

// Public cron trigger (secret-protected inside the handler)
router.post('/cron', cronTrigger);

// Public image proxy — <img> tags can't send auth headers; images are already public.
router.get('/image/:fileId', serveImage);

// Auth-only (no LinkedIn required)
router.get('/trending', requireAuth, getTrending);

// Auth + LinkedIn required
router.post('/generate', requireAuth, requireLinkedIn, generate);
router.post('/manual', requireAuth, requireLinkedIn, createManual);
router.post('/ai/hooks', requireAuth, requireLinkedIn, aiHooks);
router.post('/ai/transform', requireAuth, requireLinkedIn, aiTransform);
router.post('/carousel/generate', requireAuth, requireLinkedIn, generateCarousel);
router.get('/history', requireAuth, requireLinkedIn, getHistory);
router.get('/queue', requireAuth, requireLinkedIn, getQueue);
router.get('/autopilot', requireAuth, requireLinkedIn, getAutopilot);
router.put('/autopilot', requireAuth, requireLinkedIn, updateAutopilot);
router.get('/autopilot/pending', requireAuth, requireLinkedIn, getAutopilotPending);
router.post('/analytics/sync', requireAuth, requireLinkedIn, syncAnalytics);
router.get('/best-times', requireAuth, requireLinkedIn, getBestTimes);
// F6 — background job status polling.
router.get('/jobs/:id', requireAuth, requireLinkedIn, getJobStatus);

router.post('/:postId/publish', requireAuth, requireLinkedIn, publish);
router.post('/:postId/publish-carousel', requireAuth, requireLinkedIn, publishCarousel);
router.post('/:postId/schedule-carousel', requireAuth, requireLinkedIn, scheduleCarousel);
router.post('/:postId/carousel-pdf', requireAuth, requireLinkedIn, downloadCarouselPdf);
router.post('/:postId/regenerate-image', requireAuth, requireLinkedIn, regenerateImage);
router.post('/:postId/image-variants', requireAuth, requireLinkedIn, imageVariants);
router.post('/:postId/set-image', requireAuth, requireLinkedIn, setImage);
router.post('/:postId/upload-image', requireAuth, requireLinkedIn, uploadSingleImage, uploadPostImage);
router.post('/:postId/schedule', requireAuth, requireLinkedIn, schedule);
router.patch('/:postId/reschedule', requireAuth, requireLinkedIn, reschedule);
router.patch('/:postId', requireAuth, requireLinkedIn, updatePost);
router.delete('/:postId/cancel', requireAuth, requireLinkedIn, cancelScheduledPost);
router.delete('/:postId', requireAuth, requireLinkedIn, deletePost);

module.exports = router;
