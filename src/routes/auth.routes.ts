import { Router } from 'express';
import { linkedinCallback, getMe, logout } from '../controllers/auth.controller';

const router = Router();

router.get('/linkedin/callback', linkedinCallback);
router.get('/me', getMe);
router.post('/logout', logout);

export default router;
