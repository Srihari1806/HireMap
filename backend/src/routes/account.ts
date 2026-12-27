import { Router } from 'express';
import { authenticate, type AuthRequest } from '../middleware/auth.js';
import { createMcpToken, deleteAccount, exportAccount } from '../services/account.js';

const router = Router();
router.use(authenticate);
router.get('/export', async (req: AuthRequest, res, next) => { try { res.setHeader('Content-Disposition', 'attachment; filename="hiremap-export.json"'); res.json(await exportAccount(req.user!.id)); } catch (e) { next(e); } });
router.delete('/', async (req: AuthRequest, res, next) => { try { res.json(await deleteAccount(req.user!.id, req.body?.confirm)); } catch (e) { next(e); } });
router.post('/mcp-token', async (req: AuthRequest, res, next) => { try { res.json(createMcpToken(req.user!.id)); } catch (e) { next(e); } });
export default router;
