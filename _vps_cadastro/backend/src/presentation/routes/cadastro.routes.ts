import fs from 'fs';
import { Router, Request, Response } from 'express';
import multer from 'multer';
import {
  ACTIVITY_TIMES,
  INCOME_TYPES,
  REFERENCE_RELATIONS,
  cadastroService,
  fichaSubmitSchema,
} from '../../application/services/cadastro.service.js';
import {
  NEXUS_PJ_ALLOWED_CITIES,
  NEXUS_PJ_CITIES_LABEL,
  NEXUS_PJ_COMPANY_ID,
  NEXUS_PJ_FATURAMENTO,
  NEXUS_PJ_TEMPO_CNPJ,
  NEXUS_PJ_VALORES,
} from '../../shared/constants/cadastro-companies.js';
import {
  UPLOAD_MAX_BYTES,
  UPLOAD_MIMES,
  catalogoDocumentos,
} from '../../shared/constants/cadastro-documentos.js';
import {
  listarRascunho,
  removerDoRascunho,
  salvarNoRascunho,
} from '../../infrastructure/cadastro/cadastro-storage.service.js';
import { authenticate, tenantGuard, authorize } from '../middlewares/auth.middleware.js';
import { asyncHandler } from '../middlewares/validate.middleware.js';

const router = Router();

// Em memória: o arquivo só vai para o disco depois de validado o token e o
// tipo de documento, para um link inválido não conseguir escrever nada.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: UPLOAD_MAX_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (!UPLOAD_MIMES.has(file.mimetype)) {
      cb(new Error('Envie uma foto (JPG, PNG) ou um PDF.'));
      return;
    }
    cb(null, true);
  },
});

/* ------------------------------------------------------------------ */
/* Rotas PÚBLICAS — declaradas antes do authenticate                   */
/* ------------------------------------------------------------------ */

/** Identifica a financeira dona do link e devolve as opções do formulário. */
router.get(
  '/publico/:token',
  asyncHandler(async (req: Request, res: Response) => {
    const empresa = await cadastroService.resolveToken(String(req.params.token));
    const isPj = empresa.empresaId === NEXUS_PJ_COMPANY_ID;
    res.json({
      success: true,
      data: {
        empresa_id: empresa.empresaId,
        empresa_nome: empresa.empresaNome,
        logo_url: empresa.logoUrl,
        modalidade: isPj ? 'pj' : 'pf',
        opcoes: {
          tipos_renda: INCOME_TYPES,
          tempos_atividade: ACTIVITY_TIMES,
          relacoes_referencia: REFERENCE_RELATIONS,
          documentos: catalogoDocumentos(),
          upload_max_bytes: UPLOAD_MAX_BYTES,
          ...(isPj
            ? {
                cidades: [...NEXUS_PJ_ALLOWED_CITIES],
                cidades_label: NEXUS_PJ_CITIES_LABEL,
                tempos_cnpj: [...NEXUS_PJ_TEMPO_CNPJ],
                faturamento: [...NEXUS_PJ_FATURAMENTO],
                valores: [...NEXUS_PJ_VALORES],
              }
            : {}),
        },
      },
    });
  })
);

/* --- Documentos, enviados enquanto o cliente preenche a ficha --- */

/** Lista o que já foi anexado ao rascunho (o cliente pode voltar depois). */
router.get(
  '/publico/:token/documentos/:rascunho',
  asyncHandler(async (req: Request, res: Response) => {
    await cadastroService.resolveToken(String(req.params.token));
    res.json({ success: true, data: listarRascunho(String(req.params.rascunho)) });
  })
);

router.post(
  '/publico/:token/documentos/:rascunho',
  (req, res, next) => {
    upload.single('arquivo')(req, res, (err) => {
      if (err) {
        const tamanho = /file too large/i.test(err.message)
          ? `Arquivo muito grande. O limite é ${Math.round(UPLOAD_MAX_BYTES / 1024 / 1024)} MB.`
          : err.message;
        return res.status(400).json({ success: false, error: tamanho });
      }
      next();
    });
  },
  asyncHandler(async (req: Request, res: Response) => {
    await cadastroService.resolveToken(String(req.params.token));

    if (!req.file) {
      res.status(400).json({ success: false, error: 'Nenhum arquivo recebido' });
      return;
    }

    const doc = salvarNoRascunho(
      String(req.params.rascunho),
      req.file,
      String(req.body?.tipo || '')
    );
    res.status(201).json({ success: true, data: doc });
  })
);

router.delete(
  '/publico/:token/documentos/:rascunho/:docId',
  asyncHandler(async (req: Request, res: Response) => {
    await cadastroService.resolveToken(String(req.params.token));
    const ok = removerDoRascunho(String(req.params.rascunho), String(req.params.docId));
    if (!ok) {
      res.status(404).json({ success: false, error: 'Documento não encontrado' });
      return;
    }
    res.json({ success: true });
  })
);

/** Recebe a ficha preenchida pelo cliente. */
router.post(
  '/publico/:token',
  asyncHandler(async (req: Request, res: Response) => {
    const parsed = fichaSubmitSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        error: 'Confira os campos destacados',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const forwarded = req.headers['x-forwarded-for'];
    const ip = Array.isArray(forwarded)
      ? forwarded[0]
      : (forwarded || '').split(',')[0].trim() || req.ip || null;

    const result = await cadastroService.submit(String(req.params.token), parsed.data, {
      ip,
      userAgent: req.headers['user-agent'] || null,
    });

    res.status(201).json({ success: true, data: result });
  })
);

/* ------------------------------------------------------------------ */
/* Rotas autenticadas                                                  */
/* ------------------------------------------------------------------ */

router.use(authenticate, tenantGuard);

/** Financeiras que o login pode ver, com contagem de fichas. */
router.get(
  '/empresas',
  asyncHandler(async (req: Request, res: Response) => {
    const data = await cadastroService.listCompanies(req.user!.tenantId, req.user!);
    res.json({ success: true, data });
  })
);

/** Um link por financeira acessível. */
router.get(
  '/links',
  asyncHandler(async (req: Request, res: Response) => {
    const data = await cadastroService.listLinks(req.user!.tenantId, req.user!);
    res.json({ success: true, data });
  })
);

// Trocar ou desativar link invalida o que já foi distribuído: só admin.
router.post(
  '/links/:empresaId/rotate',
  authorize('admin'),
  asyncHandler(async (req: Request, res: Response) => {
    const data = await cadastroService.rotateToken(
      req.user!.tenantId,
      req.user!,
      String(req.params.empresaId)
    );
    res.json({ success: true, data });
  })
);

router.patch(
  '/links/:empresaId',
  authorize('admin'),
  asyncHandler(async (req: Request, res: Response) => {
    const data = await cadastroService.setEnabled(
      req.user!.tenantId,
      req.user!,
      String(req.params.empresaId),
      req.body?.enabled !== false
    );
    res.json({ success: true, data });
  })
);

router.get(
  '/fichas',
  asyncHandler(async (req: Request, res: Response) => {
    const status = req.query.status as 'todos' | 'pendentes' | 'contatados' | undefined;
    const empresaId = req.query.empresa_id as string | undefined;
    const data = await cadastroService.list(req.user!.tenantId, req.user!, {
      empresa_id: empresaId && empresaId !== 'todas' ? empresaId : undefined,
      status: status || 'todos',
      search: (req.query.search as string) || '',
      limit: req.query.limit ? Number(req.query.limit) : undefined,
    });
    res.json({ success: true, data });
  })
);

router.get(
  '/fichas/:id',
  asyncHandler(async (req: Request, res: Response) => {
    const data = await cadastroService.get(
      req.user!.tenantId,
      req.user!,
      String(req.params.id)
    );
    res.json({ success: true, data });
  })
);

/** Abre um documento anexado pelo cliente. */
router.get(
  '/fichas/:id/documentos/:docId',
  asyncHandler(async (req: Request, res: Response) => {
    const { doc, caminho } = await cadastroService.getDocumento(
      req.user!.tenantId,
      req.user!,
      String(req.params.id),
      String(req.params.docId)
    );

    res.setHeader('Content-Type', doc.mime || 'application/octet-stream');
    res.setHeader('Content-Length', String(doc.tamanho));
    // Documento pessoal: não deixar em cache de proxy.
    res.setHeader('Cache-Control', 'private, no-store');
    const disposicao = req.query.download === '1' ? 'attachment' : 'inline';
    res.setHeader(
      'Content-Disposition',
      `${disposicao}; filename="${encodeURIComponent(doc.nome)}"`
    );
    fs.createReadStream(caminho).pipe(res);
  })
);

/**
 * Chamado logo após o template ser disparado pelo atendente. Se o front
 * informar o cliente resolvido na conversa, os documentos da ficha vão junto
 * para a Documentação dele — é o que alimenta a análise de crédito.
 */
router.post(
  '/fichas/:id/contatado',
  asyncHandler(async (req: Request, res: Response) => {
    const data = await cadastroService.markContacted(
      req.user!.tenantId,
      req.user!,
      String(req.params.id),
      {
        templateName: req.body?.template_name || null,
        connectionName: req.body?.connection_name || null,
      }
    );

    let documentos_arquivados = 0;
    if (req.body?.conversation_id) {
      try {
        documentos_arquivados = await cadastroService.arquivarDocumentosNoCliente(
          req.user!.tenantId,
          req.user!,
          String(req.params.id),
          String(req.body.conversation_id)
        );
      } catch (err) {
        // O template já foi enviado: falhar aqui não pode desfazer o contato.
        console.warn('[Cadastro] arquivamento de documentos falhou:', (err as Error).message);
      }
    }

    res.json({ success: true, data, documentos_arquivados });
  })
);

/** Permite desmarcar/remarcar manualmente. */
router.patch(
  '/fichas/:id',
  asyncHandler(async (req: Request, res: Response) => {
    const data = await cadastroService.setContacted(
      req.user!.tenantId,
      req.user!,
      String(req.params.id),
      req.body?.contatado === true
    );
    res.json({ success: true, data });
  })
);

export default router;
