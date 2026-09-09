import { Router, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import multer from 'multer';
import {
  getBrandingUploadDir,
  tenantBrandingService,
} from '../../application/services/tenant-branding.service.js';
import { authenticate, tenantGuard, authorize } from '../middlewares/auth.middleware.js';
import { asyncHandler } from '../middlewares/validate.middleware.js';
import { assertBannerDimensions } from '../../shared/utils/banner-image.js';

const router = Router();

const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

function createUploader(kind: 'logo' | 'banner' | 'banner-light') {
  return multer({
    storage: multer.diskStorage({
      destination: (req, _file, cb) => {
        const dir = getBrandingUploadDir(req.user!.tenantId);
        fs.mkdirSync(dir, { recursive: true });
        cb(null, dir);
      },
      filename: (_req, file, cb) => {
        const ext = path.extname(file.originalname).toLowerCase() || '.png';
        cb(null, `${kind}${ext}`);
      },
    }),
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      if (!ALLOWED_MIME.has(file.mimetype)) {
        cb(new Error('Formato inválido. Use PNG, JPG, WEBP ou GIF.'));
        return;
      }
      cb(null, true);
    },
  });
}

const uploadLogo = createUploader('logo');
const uploadBanner = createUploader('banner');
const uploadBannerLight = createUploader('banner-light');

router.use(authenticate, tenantGuard);

router.get(
  '/branding',
  asyncHandler(async (req: Request, res: Response) => {
    const data = await tenantBrandingService.getBranding(req.user!.tenantId);
    res.json({ success: true, data });
  })
);

router.post(
  '/branding/logo',
  authorize('admin'),
  (req, res, next) => {
    uploadLogo.single('file')(req, res, (err) => {
      if (err) return res.status(400).json({ success: false, error: err.message });
      next();
    });
  },
  asyncHandler(async (req: Request, res: Response) => {
    if (!req.file) throw new Error('Arquivo não enviado');
    const data = await tenantBrandingService.updateLogo(
      req.user!.tenantId,
      req.file.filename
    );
    res.json({ success: true, data });
  })
);

router.post(
  '/branding/banner',
  authorize('admin'),
  (req, res, next) => {
    uploadBanner.single('file')(req, res, (err) => {
      if (err) return res.status(400).json({ success: false, error: err.message });
      next();
    });
  },
  asyncHandler(async (req: Request, res: Response) => {
    if (!req.file) throw new Error('Arquivo não enviado');
    assertBannerDimensions(req.file.path);
    const data = await tenantBrandingService.updateBanner(
      req.user!.tenantId,
      req.file.filename
    );
    res.json({ success: true, data });
  })
);

router.delete(
  '/branding/logo',
  authorize('admin'),
  asyncHandler(async (req: Request, res: Response) => {
    const data = await tenantBrandingService.removeLogo(req.user!.tenantId);
    res.json({ success: true, data });
  })
);

router.post(
  '/branding/banner-light',
  authorize('admin'),
  (req, res, next) => {
    uploadBannerLight.single('file')(req, res, (err) => {
      if (err) return res.status(400).json({ success: false, error: err.message });
      next();
    });
  },
  asyncHandler(async (req: Request, res: Response) => {
    if (!req.file) throw new Error('Arquivo não enviado');
    assertBannerDimensions(req.file.path);
    const data = await tenantBrandingService.updateBannerLight(
      req.user!.tenantId,
      req.file.filename
    );
    res.json({ success: true, data });
  })
);

router.delete(
  '/branding/banner',
  authorize('admin'),
  asyncHandler(async (req: Request, res: Response) => {
    const data = await tenantBrandingService.removeBanner(req.user!.tenantId);
    res.json({ success: true, data });
  })
);

router.delete(
  '/branding/banner-light',
  authorize('admin'),
  asyncHandler(async (req: Request, res: Response) => {
    const data = await tenantBrandingService.removeBannerLight(req.user!.tenantId);
    res.json({ success: true, data });
  })
);

router.get(
  '/info-assistant',
  authorize('admin'),
  asyncHandler(async (req: Request, res: Response) => {
    const { infoAssistantService } = await import(
      '../../application/services/info-assistant.service.js'
    );
    const data = await infoAssistantService.getTenantSettings(req.user!.tenantId);
    res.json({ success: true, data });
  })
);

router.put(
  '/info-assistant',
  authorize('admin'),
  asyncHandler(async (req: Request, res: Response) => {
    const { infoAssistantService } = await import(
      '../../application/services/info-assistant.service.js'
    );
    const body = req.body || {};
    const data = await infoAssistantService.updateTenantSettings(req.user!.tenantId, {
      enabled: body.enabled,
      instance_id: body.instance_id === '' ? null : body.instance_id,
      allowed_phones: body.allowed_phones,
      digest_hour: body.digest_hour,
    });
    res.json({ success: true, data });
  })
);

router.get(
  '/setor-cobranca',
  authorize('admin'),
  asyncHandler(async (req: Request, res: Response) => {
    const { setorCobrancaService } = await import(
      '../../application/services/setor-cobranca.service.js'
    );
    const data = await setorCobrancaService.getSettings(req.user!.tenantId);
    res.json({ success: true, data });
  })
);

router.put(
  '/setor-cobranca',
  authorize('admin'),
  asyncHandler(async (req: Request, res: Response) => {
    const { setorCobrancaService } = await import(
      '../../application/services/setor-cobranca.service.js'
    );
    const body = req.body || {};
    const data = await setorCobrancaService.updateSettings(req.user!.tenantId, {
      due_today_release_hour: body.due_today_release_hour,
      whatsapp_instance_id:
        body.whatsapp_instance_id === '' ? null : body.whatsapp_instance_id,
      auto_dispatch_enabled: body.auto_dispatch_enabled,
    });
    res.json({ success: true, data });
  })
);

export default router;
