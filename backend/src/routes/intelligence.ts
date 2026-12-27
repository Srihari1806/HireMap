import { Router } from 'express';
import { IntelligenceService } from '../services/intelligenceService.js';
import { authenticate } from '../middleware/auth.js';

const router = Router();
router.use(authenticate);

// Get fit evaluation for a specific job
router.get('/evaluate/:jobId', async (req, res) => {
  try {
    const userId = (req as any).user.id;
    const jobId = String(req.params['jobId']);
    
    const result = await IntelligenceService.evaluateFit(userId, jobId);
    res.json(result);
  } catch (error: any) {
    res.status(error?.statusCode ?? 500).json({ error: error.message });
  }
});

// Get general intelligence stats for dashboard
router.get('/stats', async (req, res) => {
  try {
    const userId = (req as any).user.id;
    const stats = await IntelligenceService.getIntelligenceStats(userId);
    res.json(stats);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

export default router;
