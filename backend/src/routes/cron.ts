import { Router } from 'express';
import crypto from 'crypto';
import { syncDue } from '../ingestion/runner.js';
import { tickScheduler } from '../services/autopilot.js';

// Lets an external scheduler (GitHub Actions) drive the work that node-cron does in-process, for hosts that sleep.
// Off unless CRON_SECRET (24+ chars) is set; a wrong or missing secret gets the same 404 as an unknown route.
const router = Router();

const same = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

router.post('/tick', async (req, res, next) => {
  const secret = process.env['CRON_SECRET'] ?? '';
  if (secret.length < 24 || !same(req.header('x-cron-secret') ?? '', secret)) {
    res.status(404).json({ error: 'Route not found' });
    return;
  }
  try {
    const ingestion = await syncDue();
    await tickScheduler();
    res.json({ ok: true, ingestion });
  } catch (e) { next(e); }
});

export default router;
