require('dotenv/config');
const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const { logger, fmtDuration } = require('./utils/logger');
const authRoutes = require('./routes/auth.routes');
const agentRoutes = require('./routes/agent.routes');
const ideasRoutes = require('./routes/ideas.routes');
const creditRoutes = require('./routes/credit.routes');

const app = express();

// ---------------------------------------------------------------------------
// Middleware
// ---------------------------------------------------------------------------
const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3000';

app.use(
  cors({
    origin: frontendUrl,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'x-register-secret'],
  })
);

app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// ---------------------------------------------------------------------------
// HTTP access log — one line per request with status + response time.
// 4xx → warn, 5xx → error, else info. Health checks + the high-volume image
// proxy are logged at debug so they don't drown the signal.
// ---------------------------------------------------------------------------
app.use((req, res, next) => {
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    const line = `${req.method} ${req.originalUrl} → ${res.statusCode} (${fmtDuration(ms)})`;
    const quiet = req.path === '/health' || req.path.startsWith('/api/agent/image/');
    if (res.statusCode >= 500) logger.error('HTTP', line);
    else if (res.statusCode >= 400) logger.warn('HTTP', line);
    else if (quiet) logger.debug('HTTP', line);
    else logger.info('HTTP', line);
  });
  next();
});

// ---------------------------------------------------------------------------
// Health check
// ---------------------------------------------------------------------------
app.get('/health', (_req, res) => {
  res.status(200).json({
    status: 'ok',
    timestamp: new Date().toISOString(),
  });
});

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------
app.use('/api/auth', authRoutes);
app.use('/api/agent', agentRoutes);
app.use('/api/ideas', ideasRoutes);
app.use('/api/credit', creditRoutes);

// ---------------------------------------------------------------------------
// 404 handler
// ---------------------------------------------------------------------------
app.use((_req, res) => {
  res.status(404).json({
    success: false,
    message: 'Route not found.',
  });
});

// ---------------------------------------------------------------------------
// Global error handler
// ---------------------------------------------------------------------------
app.use((err, _req, res, _next) => {
  logger.error('Server', `Unhandled error: ${err.message}`);
  logger.error('Server', err.stack);

  res.status(500).json({
    success: false,
    message: 'Internal server error.',
    error: process.env.NODE_ENV === 'production' ? undefined : err.message,
  });
});

module.exports = app;
