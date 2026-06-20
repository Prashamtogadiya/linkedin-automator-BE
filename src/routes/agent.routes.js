const { Router } = require('express');
const {
  getTrending,
  generate,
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
router.get('/history', requireAuth, requireLinkedIn, getHistory);
router.get('/queue', requireAuth, requireLinkedIn, getQueue);

router.post('/:postId/publish', requireAuth, requireLinkedIn, publish);
router.post('/:postId/regenerate-image', requireAuth, requireLinkedIn, regenerateImage);
router.post('/:postId/upload-image', requireAuth, requireLinkedIn, uploadSingleImage, uploadPostImage);
router.post('/:postId/schedule', requireAuth, requireLinkedIn, schedule);
router.patch('/:postId/reschedule', requireAuth, requireLinkedIn, reschedule);
router.patch('/:postId', requireAuth, requireLinkedIn, updatePost);
router.delete('/:postId/cancel', requireAuth, requireLinkedIn, cancelScheduledPost);
router.delete('/:postId', requireAuth, requireLinkedIn, deletePost);

module.exports = router;
