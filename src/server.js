require('dotenv/config');
// Patch console FIRST so every log — including module-load logs from the requires
// below — gets a timestamp + level.
const { logger, installConsolePatch } = require('./utils/logger');
installConsolePatch();

const app = require('./app');
const { connectDB } = require('./config/db');
const { startScheduler } = require('./services/scheduler.service');
// Registers F6 job handlers with the queue (must load before any job is enqueued).
require('./services/jobHandlers');

const PORT = parseInt(process.env.PORT || '5000', 10);
const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3000';

const startServer = async () => {
  const boot = logger.time('Server', 'Startup');
  try {
    await connectDB();
    startScheduler();

    app.listen(PORT, () => {
      logger.info('Server', `Running on http://localhost:${PORT}`);
      logger.info('Server', `CORS origin: ${frontendUrl} · env: ${process.env.NODE_ENV || 'development'}`);
      boot('Ready');
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    logger.error('Server', `Failed to start: ${message}`);
    process.exit(1);
  }
};

// Surface unhandled failures instead of dying silently.
process.on('unhandledRejection', (reason) => {
  logger.error('Server', `Unhandled promise rejection: ${reason instanceof Error ? reason.stack : reason}`);
});
process.on('uncaughtException', (error) => {
  logger.error('Server', `Uncaught exception: ${error.stack || error.message}`);
  // In production (PM2) exit so the supervisor restarts a clean process. In dev
  // `node --watch` would otherwise treat the exit as a restart trigger — making
  // the server look like it "restarts itself" on an action AND scrolling the real
  // stack out of view. Stay alive in dev so the error above is visible to debug.
  if (process.env.NODE_ENV === 'production') process.exit(1);
});

startServer();
