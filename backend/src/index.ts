import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import cron from 'node-cron';
import dotenv from 'dotenv';
import fs from 'fs';

dotenv.config();

import { connectDatabase } from './utils/database.js';
import { logger } from './utils/logger.js';
import { errorHandler } from './middleware/errorHandler.js';
import type { ErrorRequestHandler } from 'express';

// Routes
import authRoutes from './routes/auth.js';
import jobRoutes from './routes/jobs.js';
import resumeRoutes from './routes/resume.js';
import roadmapRoutes from './routes/roadmap.js';
import adminRoutes from './routes/admin.js';
import intelligenceRoutes from './routes/intelligence.js';
import aiRoutes from './routes/ai.js';
import autopilotRoutes from './routes/autopilot.js';
import radarRoutes from './routes/radar.js';
import candidateRoutes from './routes/candidate.js';
import prepareRoutes from './routes/prepare.js';
import applyRoutes, { publicApply } from './routes/apply.js';
import gpsRoutes from './routes/gps.js';
import marketRoutes from './routes/market.js';
import analyticsRoutes from './routes/analytics.js';
import commandCenterRoutes from './routes/commandCenter.js';
import cronRoutes from './routes/cron.js';
import agentRoutes from './routes/agent.js';
import telegramRoutes from './routes/telegram.js';
import accountRoutes from './routes/account.js';
import { syncDue } from './ingestion/runner.js';
import { recoverRuns, tickScheduler } from './services/autopilot.js';

const app = express();
const PORT = process.env.PORT || 5000;

// ── Ensure directories exist ──────────────────────────────────
const logDir = './logs';
[logDir].forEach((dir) => {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
});

// ── Security Middleware ───────────────────────────────────────
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  })
);

app.use(
  cors({
    origin: process.env.FRONTEND_URL
      ? process.env.FRONTEND_URL.split(',')
      : ['http://localhost:5173', 'http://localhost:3000', 'https://srihari1806.github.io'],
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  })
);

// ── Rate Limiting ─────────────────────────────────────────────
const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 200,
  message: { error: 'Too many requests, please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
});

const strictLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: { error: 'Too many requests on this endpoint.' },
});

app.use(globalLimiter);

// ── Body Parsing ──────────────────────────────────────────────
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Resumes are private: there is intentionally no static file route. See GET /api/resume/:id/file.

// ── Health Check ──────────────────────────────────────────────
app.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'HireMap API',
    version: '1.0.0',
    environment: process.env.NODE_ENV || 'development',
    timestamp: new Date().toISOString(),
  });
});

app.get('/', (_req, res) => {
  res.json({
    message: '🚀 HireMap Career Intelligence API',
    version: '1.0.0',
    docs: '/api-docs',
    health: '/health',
    endpoints: {
      auth: '/api/auth',
      jobs: '/api/jobs',
      resume: '/api/resume',
      roadmap: '/api/roadmap',
      admin: '/api/admin',
      ai: '/api/ai',
      autopilot: '/api/autopilot',
    },
  });
});

// ── API Docs (simple JSON) ────────────────────────────────────
app.get('/api-docs', (_req, res) => {
  res.json({
    title: 'HireMap API Documentation',
    version: '1.0.0',
    baseUrl: `http://localhost:${PORT}`,
    authentication: 'Bearer JWT token in Authorization header',
    endpoints: {
      auth: {
        'POST /api/auth/register': 'Exchange a Firebase ID token ({ idToken, name? }) for a HireMap JWT; creates the user on first sign-in',
        'POST /api/auth/login': 'Same exchange as register',
        'GET /api/auth/me': 'Get current user profile [auth]',
        'PATCH /api/auth/profile': 'Update user profile [auth]',
      },
      jobs: {
        'GET /api/jobs': 'List jobs (query: type, domain, location, remote, search, sortBy, page, limit)',
        'GET /api/jobs/:id': 'Get job details',
        'GET /api/jobs/stats/overview': 'Job statistics',
        'POST /api/jobs/:id/save': 'Save a job [auth]',
        'PATCH /api/jobs/:id/status': 'Update application status [auth]',
        'GET /api/jobs/user/applications': 'Get all user applications [auth]',
      },
      resume: {
        'POST /api/resume/upload': 'Upload resume PDF/DOCX, max 5 MB, content-validated, stored privately [auth, multipart field "resume"]',
        'GET /api/resume/:id/file': 'Download your own resume [auth]',
        'DELETE /api/resume/:id': 'Delete your resume and its stored file [auth]',
        'POST /api/resume/ats-check': 'Deterministic keyword/structure coverage ({ resumeId, jobId? | keywords? }) [auth]',
        'GET /api/resume/ats-history': 'Get ATS check history [auth]',
        'GET /api/resume/list': 'List uploaded resumes [auth]',
        'POST /api/resume/enhance-section': '501 until the BYOK generation path ships',
        'POST /api/resume/cover-letter': '501 until the BYOK generation path ships',
      },
      roadmap: {
        'POST /api/roadmap/generate': 'Generate AI roadmap [auth]',
        'GET /api/roadmap': 'List user roadmaps [auth]',
        'GET /api/roadmap/:id': 'Get roadmap details [auth]',
        'PATCH /api/roadmap/:id/week/:weekId/task': 'Mark task done [auth]',
        'POST /api/roadmap/skill-gap': 'Analyze skill gap [auth]',
        'DELETE /api/roadmap/:id': 'Delete roadmap [auth]',
      },
      admin: {
        'POST /api/admin/jobs': 'Manually add job [admin]',
        'PATCH /api/admin/jobs/:id/verify': 'Verify job listing [admin]',
        'DELETE /api/admin/jobs/:id': 'Deactivate job [admin]',
        'GET /api/admin/stats': 'Platform statistics [admin]',
        'GET /api/admin/users': 'List users [admin]',
      },
    },
  });
});

// ── Routes ────────────────────────────────────────────────────
app.use('/api/auth', strictLimiter, authRoutes);
app.use('/api/jobs', jobRoutes);
app.use('/api/resume', resumeRoutes);
app.use('/api/roadmap', roadmapRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/intelligence', intelligenceRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/autopilot', autopilotRoutes);
app.use('/api/radar', radarRoutes);
app.use('/api/candidate', candidateRoutes);
app.use('/api/prepare', prepareRoutes);
app.use('/api/apply', publicApply);
app.use('/api/apply', applyRoutes);
app.use('/api/gps', gpsRoutes);
app.use('/api/market', marketRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/command-center', commandCenterRoutes);
app.use('/api/cron', cronRoutes);
app.use('/api/agent', agentRoutes);
app.use('/api/telegram', telegramRoutes);
app.use('/api/account', accountRoutes);

// ── 404 Handler ───────────────────────────────────────────────
app.use((_req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

// ── Global Error Handler ──────────────────────────────────────
app.use(errorHandler as ErrorRequestHandler);

// ── Scheduled Jobs ────────────────────────────────────────────
if (process.env.ENABLE_CRON !== 'false') {
  cron.schedule('*/5 * * * *', () => {
    tickScheduler().catch((e) => logger.error('Autopilot scheduler failed', e));
  });
}

if (process.env.ENABLE_CRON !== 'false' && process.env.ENABLE_INGESTION !== 'false') {
  // Hourly check; each company only syncs once its own refresh interval (default 12h) has elapsed.
  cron.schedule('7 * * * *', () => {
    syncDue().then((r) => logger.info('ingestion tick', r)).catch((e) => logger.error('Ingestion tick failed', e));
  });
}

// ── Bootstrap ─────────────────────────────────────────────────
async function bootstrap(): Promise<void> {
  try {
    await connectDatabase();
    recoverRuns().then((n) => n && logger.info(`Resumed ${n} interrupted workflow run(s)`)).catch((e) => logger.error('Run recovery failed', e));
    
    app.listen(PORT, () => {
      logger.info(`
╔════════════════════════════════════════╗
║   🚀 HireMap API Server Running        ║
║   Port:    ${PORT}                        ║
║   Mode:    ${(process.env.NODE_ENV || 'development').padEnd(12)}           ║
║   Health:  http://localhost:${PORT}/health ║
║   Docs:    http://localhost:${PORT}/api-docs ║
╚════════════════════════════════════════╝
      `);
    });
  } catch (error) {
    logger.error('Failed to start server:', error);
    process.exit(1);
  }
}

// ── Graceful Shutdown ─────────────────────────────────────────
process.on('SIGTERM', async () => {
  logger.info('SIGTERM received — shutting down gracefully');
  process.exit(0);
});

process.on('SIGINT', async () => {
  logger.info('SIGINT received — shutting down gracefully');
  process.exit(0);
});

process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled rejection:', reason);
});

bootstrap();

export default app;
