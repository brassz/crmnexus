import { Router, Request, Response } from 'express';
import { userService } from '../../application/services/user.service.js';
import { workspaceService } from '../../application/services/workspace.service.js';
import { authenticate, tenantGuard, authorize } from '../middlewares/auth.middleware.js';
import { validate, asyncHandler } from '../middlewares/validate.middleware.js';
import {
  createEmployeeSchema,
  updateEmployeeSchema,
  assignInstancesSchema,
} from '../../shared/schemas/index.js';

const router = Router();

router.use(authenticate, tenantGuard, authorize('admin'));

router.get(
  '/',
  asyncHandler(async (req: Request, res: Response) => {
    const data = await userService.listEmployees(req.user!.tenantId);
    res.json({ success: true, data });
  })
);

router.get(
  '/assignable-workspaces',
  asyncHandler(async (req: Request, res: Response) => {
    const data = await workspaceService.listAssignableWorkspaces(req.user!.tenantId);
    res.json({ success: true, data });
  })
);

router.post(
  '/',
  validate(createEmployeeSchema),
  asyncHandler(async (req: Request, res: Response) => {
    const data = await userService.createEmployee(
      req.user!.tenantId,
      req.user!.userId,
      req.body
    );
    res.status(201).json({ success: true, data });
  })
);

router.patch(
  '/:id',
  validate(updateEmployeeSchema),
  asyncHandler(async (req: Request, res: Response) => {
    const data = await userService.updateEmployee(
      req.user!.tenantId,
      String(req.params.id),
      req.user!.userId,
      req.body
    );
    res.json({ success: true, data });
  })
);

router.delete(
  '/:id',
  asyncHandler(async (req: Request, res: Response) => {
    const data = await userService.deleteEmployee(
      req.user!.tenantId,
      String(req.params.id),
      req.user!.userId
    );
    res.json({ success: true, data });
  })
);

router.put(
  '/:id/instances',
  validate(assignInstancesSchema),
  asyncHandler(async (req: Request, res: Response) => {
    const instanceIds = await userService.setInstanceAssignments(
      req.user!.tenantId,
      String(req.params.id),
      req.body.instance_ids,
      req.user!.userId
    );
    res.json({ success: true, data: { instance_ids: instanceIds } });
  })
);

export default router;
