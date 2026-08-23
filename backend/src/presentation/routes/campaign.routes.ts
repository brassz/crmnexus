import { Router, Request, Response } from 'express';
import { CampaignService } from '../../application/services/campaign.service.js';
import { authenticate, tenantGuard } from '../middlewares/auth.middleware.js';
import { validate, asyncHandler } from '../middlewares/validate.middleware.js';
import { createDisparoSchema, messageTemplateSchema } from '../../shared/schemas/index.js';

const router = Router();
const campaignService = new CampaignService();

router.use(authenticate, tenantGuard);

router.get(
  '/stats',
  asyncHandler(async (req: Request, res: Response) => {
    const data = await campaignService.getStats(req.user!.tenantId);
    res.json({ success: true, data });
  })
);

router.get(
  '/templates',
  asyncHandler(async (req: Request, res: Response) => {
    const data = await campaignService.listTemplates(req.user!.tenantId);
    res.json({ success: true, data });
  })
);

router.post(
  '/templates',
  validate(messageTemplateSchema),
  asyncHandler(async (req: Request, res: Response) => {
    const data = await campaignService.createTemplate(
      req.user!.tenantId,
      req.user!.userId,
      req.body
    );
    res.status(201).json({ success: true, data });
  })
);

router.delete(
  '/templates/:id',
  asyncHandler(async (req: Request, res: Response) => {
    const data = await campaignService.deleteTemplate(req.user!.tenantId, String(req.params.id));
    res.json({ success: true, data });
  })
);

router.get(
  '/queue',
  asyncHandler(async (req: Request, res: Response) => {
    const campaignId = typeof req.query.campaign_id === 'string' ? req.query.campaign_id : undefined;
    const data = await campaignService.listQueue(req.user!.tenantId, campaignId);
    res.json({ success: true, data });
  })
);

router.get(
  '/',
  asyncHandler(async (req: Request, res: Response) => {
    const data = await campaignService.list(req.user!.tenantId);
    res.json({ success: true, data });
  })
);

router.get(
  '/:id',
  asyncHandler(async (req: Request, res: Response) => {
    const data = await campaignService.getById(req.user!.tenantId, String(req.params.id));
    res.json({ success: true, data });
  })
);

router.post(
  '/',
  validate(createDisparoSchema),
  asyncHandler(async (req: Request, res: Response) => {
    const data = await campaignService.createDisparo(
      req.user!.tenantId,
      req.user!.userId,
      req.body
    );
    res.status(201).json({ success: true, data });
  })
);

export default router;
