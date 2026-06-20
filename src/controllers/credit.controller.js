const CreditService = require('../services/credit.service');

/** GET /api/credit — shared Anthropic credit/usage snapshot (any logged-in user). */
const getCredit = async (req, res) => {
  try {
    const status = await CreditService.getStatus();
    res.status(200).json({ success: true, data: status });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    console.error(`[Credit Controller] getCredit failed: ${message}`);
    res.status(500).json({ success: false, message: 'Failed to load credit status.', error: message });
  }
};

/** POST /api/credit/starting — set the prepaid credit loaded onto the key. */
const setStartingCredit = async (req, res) => {
  try {
    const amount = Number(req.body?.startingCreditUsd);
    if (!Number.isFinite(amount) || amount < 0) {
      res.status(400).json({ success: false, message: 'startingCreditUsd must be a non-negative number.' });
      return;
    }
    const status = await CreditService.setStartingCredit(amount);
    res.status(200).json({ success: true, message: 'Starting credit updated.', data: status });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    console.error(`[Credit Controller] setStartingCredit failed: ${message}`);
    res.status(500).json({ success: false, message: 'Failed to update starting credit.', error: message });
  }
};

module.exports = { getCredit, setStartingCredit };
