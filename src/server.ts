import 'dotenv/config';
import app from './app';
import { connectDB } from './config/db';
import { startScheduler } from './services/scheduler.service';

const PORT = parseInt(process.env.PORT || '5000', 10);
const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3000';

const startServer = async (): Promise<void> => {
  try {
    await connectDB();
    startScheduler();

    app.listen(PORT, () => {
      console.log(`[Server] Running on http://localhost:${PORT}`);
      console.log(`[Server] CORS origin: ${frontendUrl}`);
      console.log(`[Server] Environment: ${process.env.NODE_ENV || 'development'}`);
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    console.error(`[Server] Failed to start: ${message}`);
    process.exit(1);
  }
};

// Surface unhandled failures instead of dying silently under PM2
process.on('unhandledRejection', (reason) => {
  console.error('[Server] Unhandled promise rejection:', reason);
});
process.on('uncaughtException', (error) => {
  console.error('[Server] Uncaught exception:', error);
  process.exit(1);
});

startServer();
