import { Router } from 'express';
import authRoutes from './auth.routes.js';
import clientRoutes from './client.routes.js';
import dashboardRoutes from './dashboard.routes.js';
import whatsappRoutes from './whatsapp.routes.js';
import leadRoutes from './lead.routes.js';
import automationRoutes from './automation.routes.js';
import cobrancaRoutes from './cobranca.routes.js';
import settingsRoutes from './settings.routes.js';
import calendarRoutes from './calendar.routes.js';
import campaignRoutes from './campaign.routes.js';
import reportsRoutes from './reports.routes.js';
import userRoutes from './user.routes.js';
import documentRoutes from './document.routes.js';
import pushRoutes from './push.routes.js';
import cadastroRoutes from './cadastro.routes.js';

const router = Router();

router.use('/auth', authRoutes);
router.use('/clients', clientRoutes);
router.use('/dashboard', dashboardRoutes);
router.use('/whatsapp', whatsappRoutes);
router.use('/leads', leadRoutes);
router.use('/automations', automationRoutes);
router.use('/cobranca', cobrancaRoutes);
router.use('/settings', settingsRoutes);
router.use('/calendar', calendarRoutes);
router.use('/campaigns', campaignRoutes);
router.use('/reports', reportsRoutes);
router.use('/users', userRoutes);
router.use('/documents', documentRoutes);
router.use('/push', pushRoutes);
router.use('/cadastro', cadastroRoutes);

router.get('/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

export default router;
