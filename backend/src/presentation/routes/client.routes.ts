import { Router, Request, Response } from 'express';
import { ClientService } from '../../application/services/client.service.js';
import { authenticate, tenantGuard } from '../middlewares/auth.middleware.js';
import { validate, validateQuery, asyncHandler } from '../middlewares/validate.middleware.js';
import { clientSchema, paginationSchema } from '../../shared/schemas/index.js';

const router = Router();
const clientService = new ClientService();

router.use(authenticate, tenantGuard);

router.get(
  '/',
  validateQuery(paginationSchema),
  asyncHandler(async (req: Request, res: Response) => {
    const result = await clientService.list(req.user!.tenantId, req.user!, req.query as never);
    res.json({ success: true, data: result });
  })
);

router.get(
  '/:id',
  asyncHandler(async (req: Request, res: Response) => {
    const result = await clientService.getById(req.user!.tenantId, String(req.params.id));
    res.json({ success: true, data: result });
  })
);

router.post(
  '/',
  validate(clientSchema),
  asyncHandler(async (req: Request, res: Response) => {
    const result = await clientService.create(req.user!.tenantId, req.body);
    res.status(201).json({ success: true, data: result });
  })
);

router.put(
  '/:id',
  validate(clientSchema.partial()),
  asyncHandler(async (req: Request, res: Response) => {
    const result = await clientService.update(req.user!.tenantId, String(req.params.id), req.body);
    res.json({ success: true, data: result });
  })
);

router.delete(
  '/:id',
  asyncHandler(async (req: Request, res: Response) => {
    const result = await clientService.delete(req.user!.tenantId, String(req.params.id));
    res.json({ success: true, data: result });
  })
);

export default router;
