const { Router } = require('express');
const {
  listSeries,
  createSeries,
  updateSeries,
  deleteSeries,
  listIdeas,
  createIdea,
  updateIdea,
  deleteIdea,
} = require('../controllers/ideas.controller');
const { requireAuth, requireLinkedIn } = require('../middleware/auth');

const router = Router();

// F9 — idea bank + recurring series. All routes are per-user (LinkedIn-scoped).
router.use(requireAuth, requireLinkedIn);

// Series
router.get('/series', listSeries);
router.post('/series', createSeries);
router.patch('/series/:seriesId', updateSeries);
router.delete('/series/:seriesId', deleteSeries);

// Ideas
router.get('/', listIdeas);
router.post('/', createIdea);
router.patch('/:ideaId', updateIdea);
router.delete('/:ideaId', deleteIdea);

module.exports = router;
