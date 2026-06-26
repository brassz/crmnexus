import { Router, Request, Response } from 'express';
import { AutomationService } from '../../application/services/automation.service.js';
import { authenticate, tenantGuard } from '../middlewares/auth.middleware.js';
import { validate, asyncHandler } from '../middlewares/validate.middleware.js';
import { automationToggleSchema } from '../../shared/schemas/index.js';

const router = Router();
const automationService = new AutomationService();

router.use(authenticate, tenantGuard);

router.get(
  '/',
  asyncHandler(async (req: Request, res: Response) => {
    const data = await automationService.list(req.user!.tenantId, req.user!);
    res.json({ success: true, data });
  })
);

router.get(
  '/:id',
  asyncHandler(async (req: Request, res: Response) => {
    const data = await automationService.getById(req.user!.tenantId, String(req.params.id));
    res.json({ success: true, data });
  })
);

router.patch(
  '/:id/toggle',
  validate(automationToggleSchema),
  asyncHandler(async (req: Request, res: Response) => {
    const data = await automationService.toggle(
      req.user!.tenantId,
      String(req.params.id),
      req.body.is_active
    );
    res.json({ success: true, data });
  })
);

router.get(
  '/:id/logs',
  asyncHandler(async (req: Request, res: Response) => {
    const data = await automationService.getLogs(req.user!.tenantId, String(req.params.id));
    res.json({ success: true, data });
  })
);

export default router;
