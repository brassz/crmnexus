import { Router, Request, Response } from 'express';
import { AuthService } from '../../application/services/auth.service.js';
import { tenantBrandingService } from '../../application/services/tenant-branding.service.js';
import { authenticate } from '../middlewares/auth.middleware.js';
import { validate, asyncHandler } from '../middlewares/validate.middleware.js';
import { registerSchema, loginSchema, forgotPasswordSchema, resetPasswordSchema } from '../../shared/schemas/index.js';

const router = Router();
const authService = new AuthService();

router.get(
  '/branding-public',
  asyncHandler(async (req: Request, res: Response) => {
    const slug = (req.query.slug as string) || 'nexus';
    const data = await tenantBrandingService.getBrandingBySlug(slug);
    res.json({ success: true, data });
  })
);

router.post(
  '/register',
  validate(registerSchema),
  asyncHandler(async (req: Request, res: Response) => {
    const result = await authService.register(req.body);
    res.status(201).json({ success: true, data: result });
  })
);

router.post(
  '/login',
  validate(loginSchema),
  asyncHandler(async (req: Request, res: Response) => {
    const ip = req.ip || req.socket.remoteAddress;
    const result = await authService.login(req.body, ip);
    res.json({ success: true, data: result });
  })
);

router.post(
  '/refresh',
  asyncHandler(async (req: Request, res: Response) => {
    const { refreshToken } = req.body;
    if (!refreshToken) throw new Error('Refresh token obrigatório');
    const result = await authService.refreshToken(refreshToken);
    res.json({ success: true, data: result });
  })
);

router.post(
  '/forgot-password',
  validate(forgotPasswordSchema),
  asyncHandler(async (req: Request, res: Response) => {
    const result = await authService.forgotPassword(req.body.email);
    res.json({ success: true, data: result });
  })
);

router.post(
  '/reset-password',
  validate(resetPasswordSchema),
  asyncHandler(async (req: Request, res: Response) => {
    const result = await authService.resetPassword(req.body.token, req.body.password);
    res.json({ success: true, data: result });
  })
);

router.get(
  '/me',
  authenticate,
  asyncHandler(async (req: Request, res: Response) => {
    const result = await authService.getMe(req.user!.userId);
    const workspaces = await authService.listWorkspaces(req.user!.userId);
    res.json({ success: true, data: { ...result, workspaces } });
  })
);

router.get(
  '/workspaces',
  authenticate,
  asyncHandler(async (req: Request, res: Response) => {
    const workspaces = await authService.listWorkspaces(req.user!.userId);
    res.json({ success: true, data: workspaces });
  })
);

router.post(
  '/switch-workspace',
  authenticate,
  asyncHandler(async (req: Request, res: Response) => {
    const { tenant_id } = req.body;
    if (!tenant_id) throw new Error('tenant_id é obrigatório');
    const result = await authService.switchWorkspace(req.user!.userId, String(tenant_id));
    res.json({ success: true, data: result });
  })
);

export default router;
