import { Router, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { clientDocumentService } from '../../application/services/client-document.service.js';
import { authenticate, tenantGuard } from '../middlewares/auth.middleware.js';
import { asyncHandler } from '../middlewares/validate.middleware.js';

const router = Router();

router.use(authenticate, tenantGuard);

function accessFromReq(req: Request) {
  return {
    userId: req.user!.userId,
    role: req.user!.role,
  };
}

router.get(
  '/',
  asyncHandler(async (req: Request, res: Response) => {
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const clientId = typeof req.query.client_id === 'string' ? req.query.client_id : undefined;
    const source = typeof req.query.source === 'string' ? req.query.source : undefined;
    const data = await clientDocumentService.list(req.user!.tenantId, accessFromReq(req), {
      search,
      clientId,
      source,
    });
    res.json({ success: true, data });
  })
);

router.get(
  '/:id/download',
  asyncHandler(async (req: Request, res: Response) => {
    const doc = await clientDocumentService.getById(
      req.user!.tenantId,
      String(req.params.id),
      accessFromReq(req)
    );
    const diskPath = clientDocumentService.resolveDiskPath(doc);
    const fileName = doc.name || path.basename(diskPath);

    res.setHeader('Content-Type', doc.file_type || 'application/octet-stream');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`
    );
    fs.createReadStream(diskPath).pipe(res);
  })
);

router.delete(
  '/:id',
  asyncHandler(async (req: Request, res: Response) => {
    const data = await clientDocumentService.delete(
      req.user!.tenantId,
      String(req.params.id),
      accessFromReq(req)
    );
    res.json({ success: true, data });
  })
);

export default router;
