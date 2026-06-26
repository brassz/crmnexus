import { Router, Request, Response } from 'express';
import { LeadService } from '../../application/services/lead.service.js';
import { authenticate, tenantGuard } from '../middlewares/auth.middleware.js';
import { validate, validateQuery, asyncHandler } from '../middlewares/validate.middleware.js';
import { leadSchema, paginationSchema } from '../../shared/schemas/index.js';
import { z } from 'zod';

const router = Router();
const leadService = new LeadService();

router.use(authenticate, tenantGuard);

router.get(
  '/pipelines',
  asyncHandler(async (req: Request, res: Response) => {
    const result = await leadService.listPipelines(req.user!.tenantId);
    res.json({ success: true, data: result });
  })
);

router.get(
  '/',
  validateQuery(paginationSchema.extend({ stage_id: z.string().uuid().optional(), pipeline_id: z.string().uuid().optional() })),
  asyncHandler(async (req: Request, res: Response) => {
    const result = await leadService.list(req.user!.tenantId, req.user!, req.query as never);
    res.json({ success: true, data: result });
  })
);

router.post(
  '/',
  validate(leadSchema),
  asyncHandler(async (req: Request, res: Response) => {
    const result = await leadService.create(req.user!.tenantId, req.body);
    res.status(201).json({ success: true, data: result });
  })
);

router.put(
  '/:id',
  validate(leadSchema.partial()),
  asyncHandler(async (req: Request, res: Response) => {
    const result = await leadService.update(req.user!.tenantId, String(req.params.id), req.body);
    res.json({ success: true, data: result });
  })
);

router.patch(
  '/:id/stage',
  validate(z.object({ stage_id: z.string().uuid() })),
  asyncHandler(async (req: Request, res: Response) => {
    const result = await leadService.moveStage(req.user!.tenantId, String(req.params.id), req.body.stage_id);
    res.json({ success: true, data: result });
  })
);

router.delete(
  '/:id',
  asyncHandler(async (req: Request, res: Response) => {
    const result = await leadService.delete(req.user!.tenantId, String(req.params.id));
    res.json({ success: true, data: result });
  })
);

export default router;
