import { Router, Request, Response } from 'express';
import { cobrancaExportService } from '../../infrastructure/cobranca/cobranca-export.service.js';
import { workspaceService } from '../../application/services/workspace.service.js';
import { setorCobrancaService } from '../../application/services/setor-cobranca.service.js';
import { authenticate, tenantGuard } from '../middlewares/auth.middleware.js';
import { asyncHandler } from '../middlewares/validate.middleware.js';
import {
  NEXUS_20_SLUG,
  SETOR_COBRANCA_SLUG,
} from '../../shared/constants/workspaces.js';
import type { CobrancaCompanyId } from '../../shared/constants/workspaces.js';
import { COBRANCA_COMPANY_DEFS } from '../../shared/constants/cobranca-companies.js';
import { SETOR_COBRANCA_ROUTES } from '../../shared/constants/setor-rotas.js';
import { loadCobrancaCompanyConfigs } from '../../infrastructure/cobranca/cobranca-supabase.service.js';
import type { CobrancaFetchFilter } from '../../shared/types/cobranca.types.js';

const router = Router();

router.use(authenticate, tenantGuard);

function parseBoolQuery(value: unknown): boolean {
  return value === true || value === '1' || value === 'true';
}

function parseFetchFilter(query: Request['query']): CobrancaFetchFilter | undefined {
  const active = parseBoolQuery(query.active);
  const overdue = parseBoolQuery(query.overdue);
  const due_today = parseBoolQuery(query.due_today);
  const installment = parseBoolQuery(query.installment);
  const date_from = typeof query.date_from === 'string' ? query.date_from.trim() : undefined;
  const date_to = typeof query.date_to === 'string' ? query.date_to.trim() : undefined;

  if (!active && !overdue && !due_today && !installment && !date_from && !date_to) {
    return undefined;
  }

  return {
    active,
    overdue,
    due_today,
    installment,
    date_from: date_from || undefined,
    date_to: date_to || undefined,
  };
}

async function assertCobrancaAccess(req: Request) {
  const workspaces = await workspaceService.listWorkspaces(
    req.user!.userId,
    req.user!.tenantId
  );
  const hasAccess = workspaces.some(
    (w) => w.slug === NEXUS_20_SLUG || w.slug === SETOR_COBRANCA_SLUG
  );
  if (!hasAccess) {
    throw new Error(
      'Cobranças disponíveis apenas para usuários com acesso ao Nexus 2.0 ou ao setor Cobrança'
    );
  }
}

router.get(
  '/companies',
  asyncHandler(async (req: Request, res: Response) => {
    await assertCobrancaAccess(req);

    const configured = new Set(loadCobrancaCompanyConfigs().map((c) => c.id));
    const data = COBRANCA_COMPANY_DEFS.map((def) => ({
      id: def.id,
      label: def.label,
      brand: def.brand,
      configured: configured.has(def.id),
      cities: SETOR_COBRANCA_ROUTES[def.id] || [],
    }));
    res.json({ success: true, data });
  })
);

router.get(
  '/pix-keys',
  asyncHandler(async (req: Request, res: Response) => {
    await assertCobrancaAccess(req);
    const data = await cobrancaExportService.listAllPixKeys();
    res.json({ success: true, data });
  })
);

router.get(
  '/export',
  asyncHandler(async (req: Request, res: Response) => {
    await assertCobrancaAccess(req);

    const filter = parseFetchFilter(req.query);
    const company = req.query.company as CobrancaCompanyId | undefined;
    if (company) {
      const data = await cobrancaExportService.fetchCompany(company, filter);
      res.json({ success: true, data });
      return;
    }

    const data = await cobrancaExportService.fetchAll(filter);
    res.json({ success: true, data });
  })
);

router.get(
  '/setor/status',
  asyncHandler(async (req: Request, res: Response) => {
    await assertCobrancaAccess(req);
    const data = await setorCobrancaService.getStatus(req.user!.tenantId);
    res.json({ success: true, data });
  })
);

router.get(
  '/setor/summary',
  asyncHandler(async (req: Request, res: Response) => {
    await assertCobrancaAccess(req);
    const data = await setorCobrancaService.getHomeSummary(
      req.user!.tenantId,
      req.user!.userId
    );
    const { getSupabaseAdmin } = await import('../../infrastructure/database/supabase.js');
    const { count } = await getSupabaseAdmin()
      .from('conversations')
      .select('id', { count: 'exact', head: true })
      .eq('tenant_id', req.user!.tenantId)
      .eq('status', 'open');
    res.json({
      success: true,
      data: {
        ...data,
        open_conversations: count || 0,
      },
    });
  })
);

router.get(
  '/setor/items',
  asyncHandler(async (req: Request, res: Response) => {
    await assertCobrancaAccess(req);
    const kindRaw = String(req.query.kind || 'overdue');
    const kind = kindRaw === 'due_today' ? 'due_today' : 'overdue';
    const company =
      typeof req.query.company === 'string' && req.query.company.trim()
        ? req.query.company.trim()
        : undefined;
    const city =
      typeof req.query.city === 'string' && req.query.city.trim()
        ? req.query.city.trim()
        : undefined;
    const data = await setorCobrancaService.listItems(
      req.user!.tenantId,
      req.user!.userId,
      kind,
      { company, city }
    );
    res.json({ success: true, data });
  })
);

router.get(
  '/setor/rotas',
  asyncHandler(async (req: Request, res: Response) => {
    await assertCobrancaAccess(req);
    const kindRaw = String(req.query.kind || 'overdue');
    const kind = kindRaw === 'due_today' ? 'due_today' : 'overdue';
    const data = await setorCobrancaService.listRotas(
      req.user!.tenantId,
      req.user!.userId,
      kind
    );
    res.json({ success: true, data });
  })
);

router.get(
  '/setor/visits',
  asyncHandler(async (req: Request, res: Response) => {
    await assertCobrancaAccess(req);
    const limit = req.query.limit ? Number(req.query.limit) : undefined;
    const data = await setorCobrancaService.listVisits(
      req.user!.tenantId,
      req.user!.userId,
      { limit: Number.isFinite(limit) ? limit : undefined }
    );
    res.json({ success: true, data });
  })
);

router.post(
  '/setor/visits',
  asyncHandler(async (req: Request, res: Response) => {
    await assertCobrancaAccess(req);
    const data = await setorCobrancaService.createVisit(
      req.user!.tenantId,
      req.user!.userId,
      req.body || {}
    );
    res.status(201).json({ success: true, data });
  })
);

router.delete(
  '/setor/visits/:id',
  asyncHandler(async (req: Request, res: Response) => {
    await assertCobrancaAccess(req);
    const visitId = String(req.params.id || '');
    const data = await setorCobrancaService.deleteVisit(
      req.user!.tenantId,
      req.user!.userId,
      visitId
    );
    res.json({ success: true, data });
  })
);

router.post(
  '/setor/send',
  asyncHandler(async (req: Request, res: Response) => {
    await assertCobrancaAccess(req);
    const data = await setorCobrancaService.sendOne(
      req.user!.tenantId,
      req.user!.userId,
      req.body || {}
    );
    res.json({ success: true, data });
  })
);

export default router;
