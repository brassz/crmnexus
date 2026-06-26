import { Router, Request, Response } from 'express';
import { AuthService } from '../../application/services/auth.service.js';
import { authenticate } from '../middlewares/auth.middleware.js';
import { validate, asyncHandler } from '../middlewares/validate.middleware.js';
import { registerSchema, loginSchema, forgotPasswordSchema, resetPasswordSchema } from '../../shared/schemas/index.js';

const router = Router();
const authService = new AuthService();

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
    res.json({ success: true, data: result });
  })
);

export default router;
