import { Router } from 'express';
import authRoutes from './auth.routes.js';
import clientRoutes from './client.routes.js';
import dashboardRoutes from './dashboard.routes.js';
import whatsappRoutes from './whatsapp.routes.js';
import leadRoutes from './lead.routes.js';
import automationRoutes from './automation.routes.js';
import campaignRoutes from './campaign.routes.js';

const router = Router();

router.use('/auth', authRoutes);
router.use('/clients', clientRoutes);
router.use('/dashboard', dashboardRoutes);
router.use('/whatsapp', whatsappRoutes);
router.use('/leads', leadRoutes);
router.use('/automations', automationRoutes);
router.use('/campaigns', campaignRoutes);

router.get('/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

export default router;
