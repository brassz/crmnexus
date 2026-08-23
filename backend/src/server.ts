import express from 'express';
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
import { startCampaignWorker } from './infrastructure/queue/campaign.queue.js';

const app = express();
const httpServer = createServer(app);

app.set('trust proxy', 1);

const io = new SocketServer(httpServer, {
  cors: { origin: config.corsOrigins, credentials: true },
});

io.on('connection', (socket) => {
  socket.on('join:tenant', (tenantId: string) => {
    socket.join(`tenant:${tenantId}`);
  });

  socket.on('join:conversation', (conversationId: string) => {
    socket.join(`conversation:${conversationId}`);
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

app.use(
  rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 200,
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
    startCampaignWorker();
    console.log('Campaign worker started');
  } catch (err) {
    console.warn('Campaign worker failed to start (Redis may be unavailable):', err);
  }
}

httpServer.listen(config.port, () => {
  console.log(`CRM Nexus API running on port ${config.port}`);
  console.log(`Swagger docs: ${config.apiUrl}/api/docs`);
});

export default app;
