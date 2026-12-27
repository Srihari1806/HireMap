import { Router } from 'express';
import crypto from 'crypto';
import rateLimit from 'express-rate-limit';
import { authenticate, type AuthRequest } from '../middleware/auth.js';
import { createLinkCode, handleUpdate, telegramSender, unlinkTelegram } from '../services/telegram.js';

const router = Router();
const same = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };

// Telegram calls this. It must carry the secret token we registered with setWebhook; anything else gets a 404.
router.post('/webhook', async (req, res) => {
  const secret = process.env['TELEGRAM_WEBHOOK_SECRET'];
  if (!secret || !same(req.header('x-telegram-bot-api-secret-token') ?? '', secret)) { res.status(404).json({ error: 'Route not found' }); return; }
  res.sendStatus(200);                                   // answer first: Telegram retries anything slower than a few seconds
  await handleUpdate(req.body, telegramSender).catch(() => undefined);
});

const linkLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many requests. Try again in a few minutes.' } });
router.post('/link-code', authenticate, linkLimit, async (req: AuthRequest, res, next) => { try { res.json(await createLinkCode(req.user!.id)); } catch (e) { next(e); } });
router.delete('/link', authenticate, async (req: AuthRequest, res, next) => { try { await unlinkTelegram(req.user!.id); res.json({ ok: true }); } catch (e) { next(e); } });

export default router;
