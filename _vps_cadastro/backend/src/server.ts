import express from 'express';
import path from 'path';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import morgan from 'morgan';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import { createServer } from 'http';
import { Server as SocketServer } from 'socket.io';
import swaggerJsdoc from 'swagger-jsdoc';
import swaggerUi from 'swagger-ui-express';
import { config } from './config/index.js';
import routes from './presentation/routes/index.js';
import { errorHandler } from './presentation/middlewares/validate.middleware.js';
import { startWebhookWorker } from './infrastructure/queue/webhook.queue.js';
import { startDatacrazyAutomationPoll } from './application/services/datacrazy-whatsapp.service.js';
import {
  scheduleCobrancaJobs,
  startCobrancaSchedulerWorker,
} from './infrastructure/queue/cobranca-scheduler.queue.js';
import { AutomationService } from './application/services/automation.service.js';
import { getSupabaseAdmin } from './infrastructure/database/supabase.js';
import { setRealtimeIo } from './infrastructure/realtime/socket.js';

const app = express();
const httpServer = createServer(app);

app.set('trust proxy', 1);

const io = new SocketServer(httpServer, {
  cors: { origin: config.corsOrigins, credentials: true },
});

setRealtimeIo(io);

io.on('connection', (socket) => {
  socket.on('join:tenant', (tenantId: string) => {
    if (typeof tenantId === 'string' && tenantId) {
      socket.join(`tenant:${tenantId}`);
    }
  });

  socket.on('leave:tenant', (tenantId: string) => {
    if (typeof tenantId === 'string' && tenantId) {
      socket.leave(`tenant:${tenantId}`);
    }
  });

  socket.on('join:conversation', (conversationId: string) => {
    if (typeof conversationId === 'string' && conversationId) {
      socket.join(`conversation:${conversationId}`);
    }
  });

  socket.on('leave:conversation', (conversationId: string) => {
    if (typeof conversationId === 'string' && conversationId) {
      socket.leave(`conversation:${conversationId}`);
    }
  });
});

export { io };

app.use(helmet());
app.use(cors({ origin: config.corsOrigins, credentials: true }));
app.use(compression());
app.use(morgan(config.env === 'development' ? 'dev' : 'combined'));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// Extrai o IP real do cliente. Atrás de 2 camadas de nginx (host + container),
// o req.ip pode colapsar todos os usuários no IP do proxy. Usamos o primeiro
// endereço do X-Forwarded-For (cliente original) para dar um bucket por usuário.
function clientIpKey(req: express.Request): string {
  const xff = req.headers['x-forwarded-for'];
  const raw = Array.isArray(xff) ? xff[0] : xff;
  if (raw) {
    const first = raw.split(',')[0]?.trim();
    if (first) return first;
  }
  return req.ip || req.socket.remoteAddress || 'unknown';
}

app.use(
  rateLimit({
    windowMs: 60 * 1000,
    max: 1000,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: clientIpKey,
    validate: { trustProxy: false, xForwardedForHeader: false },
    skip: (req) => req.path === '/health' || req.path === '/api/health',
    message: { success: false, error: 'Muitas requisições, tente novamente mais tarde' },
  })
);

const swaggerSpec = swaggerJsdoc({
  definition: {
    openapi: '3.0.0',
    info: {
      title: 'CRM Nexus API',
      version: '1.0.0',
      description: 'API REST do CRM Nexus - Multi-tenant CRM com integração Evolution API',
    },
    servers: [{ url: config.apiUrl }],
    components: {
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      },
    },
    security: [{ bearerAuth: [] }],
  },
  apis: ['./src/presentation/routes/*.ts'],
});

app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec));

// Documentos das fichas moram em uploads/ porque é o diretório com volume
// persistente, mas são RG, holerite e comprovante de residência: só saem pela
// rota autenticada /api/cadastro/fichas/:id/documentos/:docId.
app.use('/api/uploads/fichas', (_req, res) => {
  res.status(404).json({ success: false, error: 'Não encontrado' });
});
app.use('/api/uploads', express.static(path.join(process.cwd(), 'uploads')));
app.use('/api', routes);
app.use(errorHandler);

if (config.env !== 'test') {
  try {
    startWebhookWorker();
    console.log('Webhook worker started');
  } catch (err) {
    console.warn('Webhook worker failed to start (Redis may be unavailable):', err);
  }

  try {
    startDatacrazyAutomationPoll();
    console.log('Datacrazy automation poll started');
  } catch (err) {
    console.warn('Datacrazy poll failed to start:', err);
  }

  try {
    startCobrancaSchedulerWorker();
    scheduleCobrancaJobs().then(() => console.log('Cobranca scheduler started'));
  } catch (err) {
    console.warn('Cobranca scheduler failed to start:', err);
  }

  // Ficha abandonada depois de anexar as fotos deixa RG e holerite no disco.
  void (async () => {
    const { limparRascunhosAntigos } = await import(
      './infrastructure/cadastro/cadastro-storage.service.js'
    );
    const varrer = () => {
      try {
        const { pastas, bytes } = limparRascunhosAntigos(48);
        if (pastas) {
          console.log(
            `[Cadastro] ${pastas} rascunho(s) abandonados removidos ` +
              `(${Math.round(bytes / 1024)} KB)`
          );
        }
      } catch (err) {
        console.warn('[Cadastro] limpeza de rascunhos falhou:', err);
      }
    };
    varrer();
    setInterval(varrer, 6 * 60 * 60 * 1000).unref();
  })();
}

httpServer.listen(config.port, () => {
  console.log(`CRM Nexus API running on port ${config.port}`);
  console.log(`Swagger docs: ${config.apiUrl}/api/docs`);

  void (async () => {
    try {
      const { workspaceService } = await import('./application/services/workspace.service.js');
      await workspaceService.ensureNexus20Tenant();
      await workspaceService.ensureSetorCobrancaTenant();
      console.log('Nexus 2.0 + Setor Cobrança tenants ensured');
    } catch (err) {
      console.warn('Workspace bootstrap failed:', err);
    }
  })();

  void (async () => {
    try {
      const db = getSupabaseAdmin();
      const { data: tenants } = await db.from('tenants').select('id');
      const automationService = new AutomationService();
      await Promise.all(
        (tenants || []).map(async (t) => {
          await automationService.syncWelcomeFlow(t.id);
          await automationService.syncCreditApprovalFlow(t.id);
          const { data: admin } = await db
            .from('users')
            .select('id')
            .eq('tenant_id', t.id)
            .eq('role', 'admin')
            .limit(1)
            .maybeSingle();
          if (admin?.id) {
            await automationService.ensureCreditApproval(t.id, admin.id);
            await automationService.ensureCreditRejection(t.id, admin.id);
            await automationService.ensureWelcomePjAtendimento(t.id, admin.id);
          }
          await automationService.syncCreditRejectionFlow(t.id);
        })
      );
      console.log('Welcome + credit approval automation flows synced');
    } catch (err) {
      console.warn('Automation flow sync failed:', err);
    }
  })();
});

export default app;
