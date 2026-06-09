import { Router } from 'express';
import {
  getTrending,
  generate,
  publish,
  schedule,
  reschedule,
  updatePost,
  cancelScheduledPost,
  getHistory,
  getQueue,
  cronTrigger,
} from '../controllers/agent.controller';
import { requireAuth } from '../middleware/auth';

const router = Router();

// Public cron trigger (secret-protected in handler)
router.post('/cron', cronTrigger);

// Authenticated routes
router.get('/trending', requireAuth, getTrending);
router.post('/generate', requireAuth, generate);
router.get('/history', requireAuth, getHistory);
router.get('/queue', requireAuth, getQueue);

router.post('/:postId/publish', requireAuth, publish);
router.post('/:postId/schedule', requireAuth, schedule);
router.patch('/:postId/reschedule', requireAuth, reschedule);
router.patch('/:postId', requireAuth, updatePost);
router.delete('/:postId/cancel', requireAuth, cancelScheduledPost);

export default router;
