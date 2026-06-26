import { Router, Request, Response } from 'express';
import { DashboardService } from '../../application/services/dashboard.service.js';
import { authenticate, tenantGuard } from '../middlewares/auth.middleware.js';
import { asyncHandler } from '../middlewares/validate.middleware.js';

const router = Router();
const dashboardService = new DashboardService();

router.use(authenticate, tenantGuard);

router.get(
  '/stats',
  asyncHandler(async (req: Request, res: Response) => {
    const result = await dashboardService.getStats(req.user!.tenantId);
    res.json({ success: true, data: result });
  })
);

router.get(
  '/charts/leads',
  asyncHandler(async (req: Request, res: Response) => {
    const days = parseInt(req.query.days as string) || 30;
    const result = await dashboardService.getLeadsChart(req.user!.tenantId, days);
    res.json({ success: true, data: result });
  })
);

router.get(
  '/charts/messages',
  asyncHandler(async (req: Request, res: Response) => {
    const days = parseInt(req.query.days as string) || 30;
    const result = await dashboardService.getMessagesChart(req.user!.tenantId, days);
    res.json({ success: true, data: result });
  })
);

router.get(
  '/charts/funnel',
  asyncHandler(async (req: Request, res: Response) => {
    const result = await dashboardService.getFunnelData(req.user!.tenantId);
    res.json({ success: true, data: result });
  })
);

export default router;
