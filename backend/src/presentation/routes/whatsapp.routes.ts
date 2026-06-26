import { Router, Request, Response } from 'express';
import { getSupabaseAdmin } from '../../infrastructure/database/supabase.js';
import { evolutionApi } from '../../infrastructure/evolution/evolution-api.service.js';
import { enqueueWebhookEvent } from '../../infrastructure/queue/webhook.queue.js';
import { config } from '../../config/index.js';
import { WhatsAppService, resolveSendRecipient } from '../../application/services/whatsapp.service.js';
import { authenticate, tenantGuard, authorize } from '../middlewares/auth.middleware.js';
import { validate, asyncHandler } from '../middlewares/validate.middleware.js';
import { whatsappInstanceSchema, sendMessageSchema, convertConversationSchema } from '../../shared/schemas/index.js';

const router = Router();
const db = getSupabaseAdmin();
const whatsappService = new WhatsAppService();

// Webhook público (Evolution API)
router.post(
  '/webhook/:instanceName',
  asyncHandler(async (req: Request, res: Response) => {
    const { instanceName } = req.params;
    const eventType = (req.body.event || req.body.type || 'unknown') as string;

    const { data: instance } = await db
      .from('whatsapp_instances')
      .select('id, tenant_id')
      .eq('instance_name', instanceName)
      .single();

    const { data: event } = await db
      .from('webhook_events')
      .insert({
        tenant_id: instance?.tenant_id,
        instance_id: instance?.id,
        event_type: eventType,
        payload: req.body,
        status: 'pending',
      })
      .select()
      .single();

    if (event) {
      await enqueueWebhookEvent({
        eventId: event.id,
        tenantId: instance?.tenant_id,
        instanceId: instance?.id,
        eventType,
        payload: req.body,
      });
    }

    res.status(200).json({ received: true });
  })
);

router.use(authenticate, tenantGuard);

router.get(
  '/instances',
  asyncHandler(async (req: Request, res: Response) => {
    const { data } = await db
      .from('whatsapp_instances')
      .select('*')
      .eq('tenant_id', req.user!.tenantId)
      .order('created_at', { ascending: false });
    res.json({ success: true, data });
  })
);

router.post(
  '/instances',
  authorize('admin', 'manager'),
  validate(whatsappInstanceSchema),
  asyncHandler(async (req: Request, res: Response) => {
    const { name, instance_name } = req.body;
    const fullInstanceName = `${req.user!.tenantId.slice(0, 8)}-${instance_name}`;

    try {
      await evolutionApi.createInstance(fullInstanceName);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (!msg.includes('already in use') && !msg.includes('já está em uso')) {
        throw err;
      }
    }

    const webhookUrl = `${config.apiUrl}/api/whatsapp/webhook/${fullInstanceName}`;
    try {
      await evolutionApi.setWebhook(fullInstanceName, webhookUrl, [
        'MESSAGES_UPSERT',
        'CONNECTION_UPDATE',
        'QRCODE_UPDATED',
        'MESSAGES_UPDATE',
      ]);
    } catch {
      // webhook opcional — instância pode funcionar sem
    }

    const { data, error } = await db
      .from('whatsapp_instances')
      .insert({
        tenant_id: req.user!.tenantId,
        name,
        instance_name: fullInstanceName,
        status: 'connecting',
      })
      .select()
      .single();

    if (error) throw new Error(error.message);

    const qrData = await evolutionApi.connectInstance(fullInstanceName) as Record<string, unknown>;
    const qrBase64 = evolutionApi.extractQrCode(qrData);
    if (qrBase64) {
      await db.from('whatsapp_instances').update({ qr_code: qrBase64, status: 'qr_code' }).eq('id', data.id);
      data.qr_code = qrBase64;
      data.status = 'qr_code';
    }

    res.status(201).json({ success: true, data });
  })
);

router.get(
  '/instances/:id/qrcode',
  asyncHandler(async (req: Request, res: Response) => {
    const { data: instance } = await db
      .from('whatsapp_instances')
      .select('*')
      .eq('tenant_id', req.user!.tenantId)
      .eq('id', req.params.id)
      .single();

    if (!instance) throw new Error('Instância não encontrada');

    const qrData = await evolutionApi.getQrCode(instance.instance_name) as Record<string, unknown>;
    const qrBase64 = evolutionApi.extractQrCode(qrData);
    if (qrBase64) {
      await db.from('whatsapp_instances').update({ qr_code: qrBase64, status: 'qr_code' }).eq('id', instance.id);
    }

    res.json({ success: true, data: { qr_code: qrBase64 || instance.qr_code, status: instance.status } });
  })
);

router.post(
  '/instances/:id/disconnect',
  authorize('admin', 'manager'),
  asyncHandler(async (req: Request, res: Response) => {
    const { data: instance } = await db
      .from('whatsapp_instances')
      .select('*')
      .eq('tenant_id', req.user!.tenantId)
      .eq('id', req.params.id)
      .single();

    if (!instance) throw new Error('Instância não encontrada');

    await evolutionApi.logoutInstance(instance.instance_name);
    await db.from('whatsapp_instances').update({ status: 'disconnected', qr_code: null }).eq('id', instance.id);

    res.json({ success: true, message: 'Desconectado' });
  })
);

router.get(
  '/conversations',
  asyncHandler(async (req: Request, res: Response) => {
    const shouldSync = req.query.sync === 'true' || req.query.sync === '1';
    if (shouldSync) {
      try {
        await whatsappService.syncAllInstances(req.user!.tenantId);
      } catch (err) {
        console.warn('[WhatsApp] sync on list failed:', err instanceof Error ? err.message : err);
      }
    }

    let query = db
      .from('conversations')
      .select('*')
      .eq('tenant_id', req.user!.tenantId)
      .order('last_message_at', { ascending: false, nullsFirst: false });

    if (req.user!.role === 'attendant') {
      query = query.or(`assigned_to.eq.${req.user!.userId},assigned_to.is.null`);
    }

    const status = req.query.status as string;
    if (status) query = query.eq('status', status);
    if (req.query.archived === 'true') query = query.eq('is_archived', true);

    const { data } = await query.limit(50);
    res.json({ success: true, data });
  })
);

router.post(
  '/sync',
  asyncHandler(async (req: Request, res: Response) => {
    const result = await whatsappService.syncAllInstances(req.user!.tenantId);
    res.json({ success: true, data: result });
  })
);

router.post(
  '/instances/:id/sync',
  asyncHandler(async (req: Request, res: Response) => {
    const result = await whatsappService.syncChats(req.user!.tenantId, String(req.params.id));
    res.json({ success: true, data: result });
  })
);

router.get(
  '/conversations/:id/messages',
  asyncHandler(async (req: Request, res: Response) => {
    const { data } = await db
      .from('messages')
      .select('*')
      .eq('conversation_id', req.params.id)
      .eq('tenant_id', req.user!.tenantId)
      .order('created_at', { ascending: true })
      .limit(100);

    res.json({ success: true, data });
  })
);

router.post(
  '/messages/send',
  validate(sendMessageSchema),
  asyncHandler(async (req: Request, res: Response) => {
    const { conversation_id, content, type } = req.body;

    const { data: conversation } = await db
      .from('conversations')
      .select('*, whatsapp_instances(*)')
      .eq('id', conversation_id)
      .eq('tenant_id', req.user!.tenantId)
      .single();

    if (!conversation) throw new Error('Conversa não encontrada');

    const instance = conversation.whatsapp_instances as { instance_name: string };
    const number = resolveSendRecipient(conversation.remote_jid);

    let evolutionResult: { key?: { id?: string } } | undefined;
    if (type === 'text') {
      evolutionResult = await evolutionApi.sendText(instance.instance_name, number, content) as { key?: { id?: string } };
    }

    const { data: message } = await db
      .from('messages')
      .insert({
        tenant_id: req.user!.tenantId,
        conversation_id,
        instance_id: conversation.instance_id,
        external_id: evolutionResult?.key?.id,
        direction: 'outbound',
        type,
        content,
        sent_by: req.user!.userId,
        status: 'sent',
      })
      .select()
      .single();

    res.json({ success: true, data: message });
  })
);

router.post(
  '/conversations/:id/convert-crm',
  validate(convertConversationSchema),
  asyncHandler(async (req: Request, res: Response) => {
    const result = await whatsappService.convertToCrm(
      req.user!.tenantId,
      req.user!.userId,
      String(req.params.id),
      req.body
    );
    res.status(201).json({ success: true, data: result });
  })
);

router.post(
  '/conversations/:id/assign',
  asyncHandler(async (req: Request, res: Response) => {
    const { user_id } = req.body;
    const { data } = await db
      .from('conversations')
      .update({ assigned_to: user_id || req.user!.userId, status: 'open' })
      .eq('id', req.params.id)
      .eq('tenant_id', req.user!.tenantId)
      .select()
      .single();

    res.json({ success: true, data });
  })
);

router.post(
  '/conversations/:id/close',
  asyncHandler(async (req: Request, res: Response) => {
    const { data } = await db
      .from('conversations')
      .update({ status: 'closed', closed_at: new Date().toISOString(), closed_by: req.user!.userId })
      .eq('id', req.params.id)
      .eq('tenant_id', req.user!.tenantId)
      .select()
      .single();

    res.json({ success: true, data });
  })
);

export default router;
