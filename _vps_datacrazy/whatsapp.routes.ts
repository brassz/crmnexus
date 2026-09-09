import { Router, Request, Response } from 'express';
import { getSupabaseAdmin } from '../../infrastructure/database/supabase.js';
import { evolutionApi } from '../../infrastructure/evolution/evolution-api.service.js';
import { enqueueWebhookEvent } from '../../infrastructure/queue/webhook.queue.js';
import { config } from '../../config/index.js';
import { whatsappService, resolveSendRecipient } from '../../application/services/whatsapp.service.js';
import { tagService } from '../../application/services/tag.service.js';
import {
  assertConversationBelongsToInstance,
  assertUserCanAccessInstanceAsync,
  canUserAccessInstance,
  filterInstancesForUser,
  getConversationInstance,
  getIntegrationType,
  isAdminOnlyInstance,
  resolveAccessibleInstanceIds,
} from '../../application/services/whatsapp-access.service.js';
import { whatsappInstanceService } from '../../application/services/whatsapp-instance.service.js';
import { datacrazyWhatsappService } from '../../application/services/datacrazy-whatsapp.service.js';
import { datacrazyApi } from '../../infrastructure/datacrazy/datacrazy-api.service.js';
import { resolveDatacrazyMetaCredentials } from '../../application/services/datacrazy-meta-credentials.js';
import {
  isMetaAuthError,
  metaAuthErrorMessage,
  sendMetaTextMessage,
  sendMetaMediaMessage,
  sendMetaTemplateMessage,
  listMessageTemplates,
  listMessageTemplatesForInstance,
  listMessageTemplatesWithCredentials,
  formatTemplatePreview,
  resolveMetaMediaType,
  brazilianPhoneVariants,
  type MetaTemplate,
} from '../../infrastructure/meta/meta-cloud.service.js';
import { processMetaCloudWebhook } from '../../application/services/meta-webhook.service.js';
import { resolveMessageMedia } from '../../application/services/message-media.service.js';
import {
  buildInstanceWebhookUrl,
  getWebhookEvents,
} from '../../application/services/whatsapp-webhook.service.js';
import {
  automationExecutor,
  isWelcomeSlashCommand,
} from '../../application/services/automation-executor.service.js';
import { deleteAutomationSession } from '../../infrastructure/cache/automation-session.store.js';
import { emitWhatsAppMessage } from '../../infrastructure/realtime/socket.js';
import { clientDocumentService } from '../../application/services/client-document.service.js';
import { creditAnalysisService } from '../../application/services/credit-analysis.service.js';
import { authenticate, tenantGuard, authorize } from '../middlewares/auth.middleware.js';
import { validate, asyncHandler } from '../middlewares/validate.middleware.js';
import {
  whatsappInstanceSchema,
  sendMessageSchema,
  sendTemplateMessageSchema,
  convertConversationSchema,
  tagSchema,
  conversationTagsSchema,
} from '../../shared/schemas/index.js';

const router = Router();
const db = getSupabaseAdmin();

const WEBHOOK_EVENTS = getWebhookEvents();

async function loadConversationForRequest(
  req: Request,
  conversationId: string,
  expectedInstanceId?: string
) {
  const { data: conversation } = await db
    .from('conversations')
    .select('*, whatsapp_instances(*)')
    .eq('id', conversationId)
    .eq('tenant_id', req.user!.tenantId)
    .single();

  if (!conversation) throw new Error('Conversa não encontrada');

  const instance = getConversationInstance(conversation);
  if (!instance) throw new Error('Instância WhatsApp não encontrada');
  await assertUserCanAccessInstanceAsync(req.user!, instance);

  if (expectedInstanceId) {
    assertConversationBelongsToInstance(conversation, expectedInstanceId);
  }

  if (req.user!.role === 'attendant') {
    const assignedTo = conversation.assigned_to as string | null | undefined;
    if (assignedTo && assignedTo !== req.user!.userId) {
      throw new Error('Conversa não disponível para este atendente');
    }
  }

  return conversation;
}

async function setupInstanceWebhook(fullInstanceName: string) {
  const webhookUrl = buildInstanceWebhookUrl(fullInstanceName);
  try {
    await evolutionApi.setWebhook(fullInstanceName, webhookUrl, [...WEBHOOK_EVENTS]);
  } catch (err) {
    console.warn(
      `[WhatsApp] webhook ${fullInstanceName}:`,
      err instanceof Error ? err.message : err
    );
  }
}

async function handleEvolutionWebhook(req: Request, res: Response) {
  const instanceName = req.params.instanceName;
  const suffix = typeof req.params.eventSuffix === 'string' ? req.params.eventSuffix : undefined;
  const eventFromSuffix = suffix
    ? suffix.toUpperCase().replace(/-/g, '_')
    : undefined;
  const eventType = (req.body.event || req.body.type || eventFromSuffix || 'unknown') as string;
  const normalizedEvent = eventType.toLowerCase().replace(/_/g, '.');

  const { data: instances } = await db
    .from('whatsapp_instances')
    .select('id, tenant_id, integration_type, settings')
    .eq('instance_name', instanceName);

  if (!instances?.length) {
    console.warn(`[WhatsApp] webhook sem instância registrada: ${instanceName} (${eventType})`);
  }

  const targets = instances?.length ? instances : [null];

  for (const instance of targets) {
    // Cloud API: inbound vem do webhook Meta. Evolution só pode reenviar fromMe
    // (mensagens enviadas no celular / app) — evita duplicar inbound e recupera ecos.
    if (
      instance &&
      (normalizedEvent === 'messages.upsert' || normalizedEvent === 'messages.set')
    ) {
      const integration = getIntegrationType(instance);
      if (integration === 'whatsapp-cloud') {
        const raw = req.body?.data;
        const messages = Array.isArray(raw) ? raw : raw ? [raw] : [];
        const fromMeOnly = messages.filter(
          (m: { key?: { fromMe?: boolean } }) => m?.key?.fromMe === true
        );
        if (!fromMeOnly.length) continue;

        const filteredBody = {
          ...req.body,
          data: Array.isArray(raw) ? fromMeOnly : fromMeOnly[0],
        };

        const { data: event } = await db
          .from('webhook_events')
          .insert({
            tenant_id: instance.tenant_id ?? null,
            instance_id: instance.id ?? null,
            event_type: eventType,
            payload: filteredBody,
            status: 'pending',
          })
          .select()
          .single();

        if (event) {
          await enqueueWebhookEvent({
            eventId: event.id,
            tenantId: instance.tenant_id,
            instanceId: instance.id,
            eventType,
            payload: filteredBody,
          });
        }
        continue;
      }
    }

    if (
      instance &&
      (normalizedEvent === 'messages.update' || normalizedEvent === 'send.message.update')
    ) {
      const integration = getIntegrationType(instance);
      if (integration === 'whatsapp-cloud') {
        // Status de entrega Cloud vem do Meta; ignora updates Evolution
        continue;
      }
    }

    const { data: event } = await db
      .from('webhook_events')
      .insert({
        tenant_id: instance?.tenant_id ?? null,
        instance_id: instance?.id ?? null,
        event_type: eventType,
        payload: req.body,
        status: 'pending',
      })
      .select()
      .single();

    if (event && instance) {
      await enqueueWebhookEvent({
        eventId: event.id,
        tenantId: instance.tenant_id,
        instanceId: instance.id,
        eventType,
        payload: req.body,
      });
    }
  }

  res.status(200).json({ received: true });
}

async function connectInstanceQr(fullInstanceName: string) {
  await setupInstanceWebhook(fullInstanceName);
  return evolutionApi.connectForQr(fullInstanceName) as Promise<Record<string, unknown>>;
}

// Meta Cloud API webhook — rotas fixas antes de /webhook/:instanceName
router.get(
  '/webhook/meta',
  asyncHandler(async (req: Request, res: Response) => {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];
    const verifyToken = config.whatsapp.cloud.metaWebhookVerifyToken || 'evolution';

    if (mode === 'subscribe' && token === verifyToken && challenge) {
      res.status(200).send(String(challenge));
      return;
    }
    res.sendStatus(403);
  })
);

router.post(
  '/webhook/meta',
  asyncHandler(async (req: Request, res: Response) => {
    res.status(200).json({ received: true });
    try {
      await processMetaCloudWebhook(req.body);
    } catch (err) {
      console.error('[WhatsApp] meta webhook:', err instanceof Error ? err.message : err);
    }
  })
);

// Webhook público (Evolution API) — aceita URL única ou por evento (/messages-upsert)
router.post(
  '/webhook/:instanceName',
  asyncHandler(handleEvolutionWebhook)
);

router.post(
  '/webhook/:instanceName/:eventSuffix',
  asyncHandler(handleEvolutionWebhook)
);

router.use(authenticate, tenantGuard);

router.get(
  '/instances',
  asyncHandler(async (req: Request, res: Response) => {
    await whatsappInstanceService.ensureConfiguredCloudInstance(req.user!.tenantId);
    await datacrazyWhatsappService.ensureLinkedInstance(req.user!.tenantId);

    const { data } = await db
      .from('whatsapp_instances')
      .select('*')
      .eq('tenant_id', req.user!.tenantId)
      .order('created_at', { ascending: false });

    const accessible = await resolveAccessibleInstanceIds(req.user!);
    const filtered = filterInstancesForUser(data || [], req.user!, accessible);

    res.json({
      success: true,
      data: filtered.map((row) => ({
        ...row,
        admin_only: isAdminOnlyInstance(row),
        integration_type: getIntegrationType(row),
      })),
    });
  })
);

router.get(
  '/datacrazy/instances',
  authorize('admin'),
  asyncHandler(async (req: Request, res: Response) => {
    if (!datacrazyApi.isConfigured()) {
      throw new Error('DATACRAZY_API_KEY não configurada no servidor');
    }
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const data = await datacrazyWhatsappService.listRemoteInstances(search);
    res.json({ success: true, data });
  })
);

router.post(
  '/instances/link-datacrazy',
  authorize('admin'),
  asyncHandler(async (req: Request, res: Response) => {
    const { datacrazy_instance_id, name, phone_number } = req.body || {};
    if (!datacrazy_instance_id) {
      throw new Error('datacrazy_instance_id é obrigatório');
    }

    const data = await datacrazyWhatsappService.linkInstance(req.user!.tenantId, {
      datacrazyInstanceId: String(datacrazy_instance_id),
      name: name ? String(name) : undefined,
      phoneNumber: phone_number ? String(phone_number) : undefined,
    });

    res.status(201).json({ success: true, data });
  })
);

router.post(
  '/instances/link-cloud',
  authorize('admin'),
  asyncHandler(async (req: Request, res: Response) => {
    const { instance_name, name, evolution_instance_id, admin_only } = req.body || {};
    if (!instance_name || !name) {
      throw new Error('instance_name e name são obrigatórios');
    }

    const data = await whatsappInstanceService.linkCloudInstance(req.user!.tenantId, {
      instance_name: String(instance_name),
      name: String(name),
      evolution_instance_id: evolution_instance_id ? String(evolution_instance_id) : undefined,
      admin_only: admin_only !== false,
    });

    res.status(201).json({ success: true, data });
  })
);

router.post(
  '/instances/restore-cloud',
  authorize('admin'),
  asyncHandler(async (req: Request, res: Response) => {
    const data = await whatsappInstanceService.restoreConfiguredCloudInstance(req.user!.tenantId);
    if (!data) {
      throw new Error('Cloud API não está disponível para este workspace');
    }
    res.json({ success: true, data, message: 'Cloud API restaurada' });
  })
);

router.post(
  '/instances',
  authorize('admin'),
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

    const webhookUrl = buildInstanceWebhookUrl(fullInstanceName);
    try {
      await evolutionApi.setWebhook(fullInstanceName, webhookUrl, [...WEBHOOK_EVENTS]);
    } catch (err) {
      console.warn(
        `[WhatsApp] webhook ${fullInstanceName}:`,
        err instanceof Error ? err.message : err
      );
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

    const qrData = await connectInstanceQr(fullInstanceName);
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
    await assertUserCanAccessInstanceAsync(req.user!, instance);

    const qrData = await connectInstanceQr(instance.instance_name);
    const qrBase64 = evolutionApi.extractQrCode(qrData);
    if (qrBase64) {
      await db.from('whatsapp_instances').update({ qr_code: qrBase64, status: 'qr_code' }).eq('id', instance.id);
    }

    res.json({ success: true, data: { qr_code: qrBase64 || instance.qr_code, status: instance.status } });
  })
);

router.post(
  '/instances/:id/disconnect',
  authorize('admin'),
  asyncHandler(async (req: Request, res: Response) => {
    const { data: instance } = await db
      .from('whatsapp_instances')
      .select('*')
      .eq('tenant_id', req.user!.tenantId)
      .eq('id', req.params.id)
      .single();

    if (!instance) throw new Error('Instância não encontrada');
    await assertUserCanAccessInstanceAsync(req.user!, instance);

    await evolutionApi.logoutInstance(instance.instance_name);
    await db.from('whatsapp_instances').update({ status: 'disconnected', qr_code: null }).eq('id', instance.id);

    res.json({ success: true, message: 'Desconectado' });
  })
);

router.patch(
  '/instances/:id',
  authorize('admin'),
  asyncHandler(async (req: Request, res: Response) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (!name) throw new Error('Nome da conexão é obrigatório');
    if (name.length > 80) throw new Error('Nome muito longo (máx. 80 caracteres)');

    const { data: instance } = await db
      .from('whatsapp_instances')
      .select('id')
      .eq('tenant_id', req.user!.tenantId)
      .eq('id', req.params.id)
      .maybeSingle();

    if (!instance) throw new Error('Instância não encontrada');

    const { data, error } = await db
      .from('whatsapp_instances')
      .update({ name, updated_at: new Date().toISOString() })
      .eq('id', req.params.id)
      .eq('tenant_id', req.user!.tenantId)
      .select()
      .single();

    if (error) throw new Error(error.message);
    res.json({ success: true, data, message: 'Nome atualizado' });
  })
);

router.delete(
  '/instances/:id',
  authorize('admin'),
  asyncHandler(async (req: Request, res: Response) => {
    const { data: instance } = await db
      .from('whatsapp_instances')
      .select('*')
      .eq('tenant_id', req.user!.tenantId)
      .eq('id', req.params.id)
      .single();

    if (!instance) throw new Error('Instância não encontrada');
    await assertUserCanAccessInstanceAsync(req.user!, instance);

    const result = await whatsappInstanceService.deleteInstance(
      req.user!.tenantId,
      String(req.params.id)
    );

    res.json({ success: true, data: result, message: 'Conexão excluída' });
  })
);

router.get(
  '/conversations',
  asyncHandler(async (req: Request, res: Response) => {
    const instanceId = req.query.instance_id as string | undefined;
    if (!instanceId) {
      throw new Error('Selecione uma conexão WhatsApp (instance_id) para listar conversas');
    }

    const { data: instance } = await db
      .from('whatsapp_instances')
      .select('id, admin_only, settings')
      .eq('tenant_id', req.user!.tenantId)
      .eq('id', instanceId)
      .single();

    if (!instance) throw new Error('Instância não encontrada');
    await assertUserCanAccessInstanceAsync(req.user!, instance);

    const shouldSync = req.query.sync === 'true' || req.query.sync === '1';
    if (shouldSync) {
      try {
        await whatsappService.syncChats(req.user!.tenantId, instanceId);
      } catch (err) {
        console.warn('[WhatsApp] sync on list failed:', err instanceof Error ? err.message : err);
      }
    }

    let query = db
      .from('conversations')
      .select('*')
      .eq('tenant_id', req.user!.tenantId)
      .eq('instance_id', instanceId)
      .order('last_message_at', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: false });

    if (req.user!.role === 'attendant') {
      query = query.or(`assigned_to.eq.${req.user!.userId},assigned_to.is.null`);
    }

    const status = req.query.status as string;
    if (status) query = query.eq('status', status);
    if (req.query.archived === 'true') {
      query = query.eq('is_archived', true);
    } else {
      // Conversas excluídas (soft-delete) ficam fora da lista
      query = query.eq('is_archived', false);
    }

    const { data } = await query.limit(200);
    const enriched = await whatsappService.enrichConversations(req.user!.tenantId, data || []);
    // Garante ordem WhatsApp: mais recente no topo
    enriched.sort((a, b) => {
      const rowA = a as Record<string, unknown>;
      const rowB = b as Record<string, unknown>;
      const ta = rowA.last_message_at ? new Date(String(rowA.last_message_at)).getTime() : 0;
      const tb = rowB.last_message_at ? new Date(String(rowB.last_message_at)).getTime() : 0;
      if (tb !== ta) return tb - ta;
      const ua = rowA.updated_at ? new Date(String(rowA.updated_at)).getTime() : 0;
      const ub = rowB.updated_at ? new Date(String(rowB.updated_at)).getTime() : 0;
      return ub - ua;
    });
    res.json({ success: true, data: enriched });
  })
);

router.get(
  '/tags',
  asyncHandler(async (req: Request, res: Response) => {
    const data = await tagService.list(req.user!.tenantId);
    res.json({ success: true, data });
  })
);

router.post(
  '/tags',
  validate(tagSchema),
  asyncHandler(async (req: Request, res: Response) => {
    const data = await tagService.create(req.user!.tenantId, req.body);
    res.status(201).json({ success: true, data });
  })
);

router.put(
  '/conversations/:id/tags',
  validate(conversationTagsSchema),
  asyncHandler(async (req: Request, res: Response) => {
    await loadConversationForRequest(
      req,
      String(req.params.id),
      req.query.instance_id as string | undefined
    );
    const tags = await tagService.setConversationTags(
      req.user!.tenantId,
      String(req.params.id),
      req.body.tag_ids
    );
    res.json({ success: true, data: { tags } });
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
    const instanceId = String(req.params.id);
    const { data: instance } = await db
      .from('whatsapp_instances')
      .select('id, integration_type, settings, admin_only')
      .eq('id', instanceId)
      .eq('tenant_id', req.user!.tenantId)
      .single();

    if (!instance) throw new Error('Instância não encontrada');
    await assertUserCanAccessInstanceAsync(req.user!, instance);

    if (getIntegrationType(instance) === 'datacrazy') {
      const data = await datacrazyWhatsappService.syncConversations(req.user!.tenantId, instanceId);
      res.json({ success: true, data });
      return;
    }

    const result = await whatsappService.syncChats(req.user!.tenantId, instanceId);
    res.json({ success: true, data: result });
  })
);

router.get(
  '/conversations/:id/messages',
  asyncHandler(async (req: Request, res: Response) => {
    const conversationId = String(req.params.id);
    await loadConversationForRequest(
      req,
      conversationId,
      req.query.instance_id as string | undefined
    );

    // Não sincroniza Datacrazy aqui — GET a cada poucos segundos gerava 429 e
    // bloqueava envio. Sync fica no POST /instances/:id/sync (polling da lista).

    await whatsappService.markConversationAsRead(req.user!.tenantId, conversationId);

    // Paginação: por padrão últimas N; `before` carrega histórico mais antigo
    const limitRaw = Number(req.query.limit);
    const limit = Number.isFinite(limitRaw)
      ? Math.min(Math.max(Math.trunc(limitRaw), 1), 500)
      : 200;
    const before =
      typeof req.query.before === 'string' && req.query.before.trim()
        ? req.query.before.trim()
        : undefined;

    let query = db
      .from('messages')
      .select('*')
      .eq('conversation_id', conversationId)
      .eq('tenant_id', req.user!.tenantId)
      .order('created_at', { ascending: false })
      .limit(limit + 1);

    if (before) {
      query = query.lt('created_at', before);
    }

    const { data, error } = await query;
    if (error) throw new Error(error.message);

    const rows = data || [];
    const hasMore = rows.length > limit;
    const page = (hasMore ? rows.slice(0, limit) : rows).reverse();

    res.json({ success: true, data: page, has_more: hasMore });
  })
);

router.post(
  '/conversations/:id/read',
  asyncHandler(async (req: Request, res: Response) => {
    const conversationId = String(req.params.id);
    await loadConversationForRequest(
      req,
      conversationId,
      req.query.instance_id as string | undefined
    );
    const data = await whatsappService.markConversationAsRead(
      req.user!.tenantId,
      conversationId
    );
    res.json({ success: true, data });
  })
);

router.post(
  '/conversations/resolve',
  asyncHandler(async (req: Request, res: Response) => {
    const digits = String(req.body?.phone || '').replace(/\D/g, '');
    if (digits.length < 10) throw new Error('Telefone do lead inválido');

    const requestedInstanceId =
      typeof req.body?.instance_id === 'string' ? req.body.instance_id : undefined;
    const contactName =
      typeof req.body?.name === 'string' && req.body.name.trim()
        ? req.body.name.trim()
        : undefined;

    const variants = brazilianPhoneVariants(digits);
    const jids = variants.map((v) => `${v}@s.whatsapp.net`);
    const accessible = await resolveAccessibleInstanceIds(req.user!);

    const { data: candidates } = await db
      .from('conversations')
      .select(
        'id, instance_id, remote_jid, contact_phone, last_message_at, is_archived, whatsapp_instances(id, status, admin_only, settings)'
      )
      .eq('tenant_id', req.user!.tenantId)
      .or(`remote_jid.in.(${jids.join(',')}),contact_phone.in.(${variants.join(',')})`)
      .order('last_message_at', { ascending: false });

    const accessibleCandidates = (candidates || []).filter((c) => {
      if (c.is_archived) return false;
      const inst = getConversationInstance(c);
      return inst ? canUserAccessInstance(req.user!, inst, accessible) : false;
    });

    const softDeleted = (candidates || []).filter((c) => {
      if (!c.is_archived) return false;
      const inst = getConversationInstance(c);
      return inst ? canUserAccessInstance(req.user!, inst, accessible) : false;
    });

    const existing =
      (requestedInstanceId &&
        accessibleCandidates.find((c) => c.instance_id === requestedInstanceId)) ||
      accessibleCandidates.find(
        (c) => (getConversationInstance(c) as { status?: string } | null)?.status === 'connected'
      ) ||
      accessibleCandidates[0];

    if (existing) {
      res.json({
        success: true,
        data: {
          conversation_id: existing.id,
          instance_id: existing.instance_id,
          created: false,
        },
      });
      return;
    }

    // Reabre conversa apagada se o usuário iniciar de novo pelo CRM
    const toRestore =
      (requestedInstanceId &&
        softDeleted.find((c) => c.instance_id === requestedInstanceId)) ||
      softDeleted[0];
    if (toRestore) {
      await db
        .from('conversations')
        .update({
          is_archived: false,
          status: 'open',
          ...(contactName ? { contact_name: contactName } : {}),
          updated_at: new Date().toISOString(),
        })
        .eq('id', toRestore.id);
      res.json({
        success: true,
        data: {
          conversation_id: toRestore.id,
          instance_id: toRestore.instance_id,
          created: false,
        },
      });
      return;
    }

    const { data: instances } = await db
      .from('whatsapp_instances')
      .select('id, instance_name, status, admin_only, settings')
      .eq('tenant_id', req.user!.tenantId)
      .order('created_at', { ascending: true });

    const allowed = filterInstancesForUser(instances || [], req.user!, accessible);
    const target =
      (requestedInstanceId && allowed.find((i) => i.id === requestedInstanceId)) ||
      allowed.find((i) => i.status === 'connected') ||
      allowed[0];

    if (!target) {
      throw new Error('Nenhuma conexão WhatsApp disponível para iniciar a conversa');
    }

    const normalizedPhone = digits.length >= 12 ? digits : `55${digits}`;
    const jid = `${normalizedPhone}@s.whatsapp.net`;

    const { data: created, error } = await db
      .from('conversations')
      .insert({
        tenant_id: req.user!.tenantId,
        instance_id: target.id,
        remote_jid: jid,
        contact_phone: normalizedPhone,
        contact_name: contactName,
        status: 'open',
        is_group: false,
      })
      .select('id, instance_id')
      .single();

    if (error || !created) {
      throw new Error(error?.message || 'Erro ao iniciar conversa');
    }

    res.status(201).json({
      success: true,
      data: {
        conversation_id: created.id,
        instance_id: created.instance_id,
        created: true,
      },
    });
  })
);

router.get(
  '/messages/:id/media',
  asyncHandler(async (req: Request, res: Response) => {
    const { data: message } = await db
      .from('messages')
      .select(
        '*, whatsapp_instances(id, instance_name, admin_only, settings, integration_type)'
      )
      .eq('id', req.params.id)
      .eq('tenant_id', req.user!.tenantId)
      .single();

    if (!message) throw new Error('Mensagem não encontrada');

    const instanceRow = message.whatsapp_instances as {
      id?: string;
      instance_name: string;
      admin_only?: boolean;
      settings?: Record<string, unknown> | null;
      integration_type?: string | null;
    };
    await assertUserCanAccessInstanceAsync(req.user!, {
      ...instanceRow,
      id: instanceRow.id || (message.instance_id as string),
    });

    const mediaTypes = ['image', 'audio', 'video', 'document', 'sticker'];
    if (!mediaTypes.includes(message.type)) {
      throw new Error('Esta mensagem não contém mídia');
    }

    const resolved = await resolveMessageMedia({
      type: message.type,
      media_url: message.media_url,
      media_mime_type: message.media_mime_type,
      media_filename: message.media_filename,
      metadata: message.metadata as Record<string, unknown> | null,
      whatsapp_instances: instanceRow,
    });

    res.json({ success: true, data: resolved });
  })
);

router.post(
  '/messages/:id/archive-document',
  asyncHandler(async (req: Request, res: Response) => {
    const { data: message } = await db
      .from('messages')
      .select('id, type, instance_id, whatsapp_instances(id, instance_name, admin_only, settings)')
      .eq('id', req.params.id)
      .eq('tenant_id', req.user!.tenantId)
      .single();

    if (!message) throw new Error('Mensagem não encontrada');

    const instanceRow = message.whatsapp_instances as unknown as {
      id?: string;
      instance_name: string;
      admin_only?: boolean;
    };
    await assertUserCanAccessInstanceAsync(req.user!, {
      ...instanceRow,
      id: instanceRow.id || (message.instance_id as string),
    });

    const data = await clientDocumentService.archiveFromMessage(
      req.user!.tenantId,
      req.user!.userId,
      String(req.params.id)
    );
    res.status(201).json({ success: true, data });
  })
);

router.post(
  '/messages/send',
  validate(sendMessageSchema),
  asyncHandler(async (req: Request, res: Response) => {
    const { conversation_id, content, type, media_url, media_mime_type, media_filename } = req.body;

    const conversation = await loadConversationForRequest(
      req,
      conversation_id,
      req.body.instance_id as string | undefined
    );

    const instance = getConversationInstance(conversation) as {
      instance_name: string;
      admin_only?: boolean;
      integration_type?: string;
      settings?: Record<string, unknown>;
    };
    if (!instance?.instance_name) throw new Error('Instância WhatsApp não encontrada');

    if (type === 'text' && isWelcomeSlashCommand(content)) {
      const data = await automationExecutor.triggerWelcomeForConversation(
        req.user!.tenantId,
        conversation_id
      );
      res.json({ success: true, data: { ...data, slash_command: true } });
      return;
    }

    const number = resolveSendRecipient(conversation.remote_jid);
    const integrationType = getIntegrationType(instance);
    const isCloud = integrationType === 'whatsapp-cloud';
    const isDatacrazy = integrationType === 'datacrazy';

    if (isDatacrazy) {
      if (type !== 'text') {
        throw new Error('Datacrazy (MVP): envio de mídia ainda não suportado. Envie texto.');
      }
      const data = await datacrazyWhatsappService.sendText({
        tenantId: req.user!.tenantId,
        conversationId: conversation_id,
        instanceId: conversation.instance_id as string,
        remoteJid: conversation.remote_jid as string,
        content,
        userId: req.user!.userId,
      });
      res.json({ success: true, data });
      return;
    }

    if (isCloud) {
      const withinWindow = await whatsappService.hasActiveMessagingWindow(
        req.user!.tenantId,
        conversation.instance_id as string,
        conversation.contact_phone as string || number
      );
      if (!withinWindow) {
        throw new Error(
          'Cloud API: este contato não mandou mensagem nas últimas 24 horas. Use um template aprovado em Mensagens rápidas (botão Templates).'
        );
      }
    }

    let evolutionResult: { key?: { id?: string } } | undefined;
    let storedMediaUrl: string | undefined;
    let storedContent = content || '';

    try {
      if (type === 'text') {
        if (isCloud) {
          const metaResult = await sendMetaTextMessage(
            conversation.contact_phone as string || number,
            content
          );
          evolutionResult = { key: { id: metaResult.messageId } };
        } else {
          evolutionResult = await evolutionApi.sendText(instance.instance_name, number, content) as {
            key?: { id?: string };
          };
        }
      } else {
        if (!media_url) throw new Error('Arquivo é obrigatório para envio de mídia');

        const mimeType =
          media_mime_type ||
          (media_url.match(/^data:([^;]+);base64,/)?.[1] ?? 'application/octet-stream');

        if (isCloud) {
          const metaType = resolveMetaMediaType(mimeType);
          const metaResult = await sendMetaMediaMessage(
            conversation.contact_phone as string || number,
            metaType,
            {
              dataUrl: media_url,
              mimeType,
              filename: media_filename,
              caption: content?.trim() || undefined,
            }
          );
          evolutionResult = { key: { id: metaResult.messageId } };
        } else {
          evolutionResult = await evolutionApi.sendMedia(
            instance.instance_name,
            number,
            type,
            media_url,
            content?.trim() || undefined,
            media_filename
          ) as { key?: { id?: string } };
        }

        storedMediaUrl = media_url.startsWith('data:') ? media_url : undefined;
        if (!storedContent.trim()) storedContent = media_filename || '';
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha ao enviar mensagem';
      if (isMetaAuthError(msg)) {
        throw new Error(metaAuthErrorMessage());
      }
      if (/OAuth|access token|190/i.test(msg)) {
        throw new Error(
          'WhatsApp Cloud API: token Meta inválido ou expirado. Atualize o token permanente (EAA...) na Evolution API.'
        );
      }
      throw err;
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
        content: storedContent,
        media_url: storedMediaUrl,
        media_mime_type: type !== 'text' ? media_mime_type : undefined,
        media_filename: type !== 'text' ? media_filename : undefined,
        sent_by: req.user!.userId,
        status: 'sent',
      })
      .select()
      .single();

    if (conversation.status === 'pending') {
      await db
        .from('conversations')
        .update({
          status: 'open',
          assigned_to: req.user!.userId,
        })
        .eq('id', conversation_id)
        .eq('tenant_id', req.user!.tenantId);
    }

    const bumpAt = new Date().toISOString();
    await db
      .from('conversations')
      .update({
        last_message_at: bumpAt,
        last_message_preview: (storedContent || '').slice(0, 100) || null,
        updated_at: bumpAt,
      })
      .eq('id', conversation_id)
      .eq('tenant_id', req.user!.tenantId);

    emitWhatsAppMessage({
      tenantId: req.user!.tenantId,
      instanceId: conversation.instance_id as string,
      conversationId: conversation_id,
      direction: 'outbound',
      messageId: message?.id,
    });

    res.json({ success: true, data: message });
  })
);

router.get(
  '/templates',
  asyncHandler(async (req: Request, res: Response) => {
    const instanceId = req.query.instance_id as string | undefined;
    // Por padrão agrega templates de todas as conexões Cloud/Datacrazy do workspace
    const allConnections = req.query.all !== '0' && req.query.all !== 'false';

    const accessible = await resolveAccessibleInstanceIds(req.user!);
    const { data: instances } = await db
      .from('whatsapp_instances')
      .select('id, name, instance_name, integration_type, settings, is_active')
      .eq('tenant_id', req.user!.tenantId)
      .eq('is_active', true);

    const visible = filterInstancesForUser(instances || [], req.user!, accessible);

    const targetInstances = (() => {
      if (!allConnections && instanceId) {
        const one = visible.find((i) => i.id === instanceId);
        if (!one) throw new Error('Instância não encontrada');
        return [one];
      }
      return visible.filter((i) => {
        const type = getIntegrationType(i);
        return type === 'whatsapp-cloud' || type === 'datacrazy';
      });
    })();

    type TemplateRow = MetaTemplate & {
      preview?: string;
      source_instance_ids?: string[];
      source_instance_names?: string[];
    };

    const byKey = new Map<string, TemplateRow>();

    const mergeTemplates = (
      list: MetaTemplate[],
      source: { id: string; name: string }
    ) => {
      for (const t of list) {
        const key = `${t.name}::${t.language}`;
        const prev = byKey.get(key);
        if (prev) {
          if (!prev.source_instance_ids?.includes(source.id)) {
            prev.source_instance_ids = [...(prev.source_instance_ids || []), source.id];
            prev.source_instance_names = [
              ...(prev.source_instance_names || []),
              source.name,
            ];
          }
          continue;
        }
        byKey.set(key, {
          ...t,
          preview: formatTemplatePreview(t),
          source_instance_ids: [source.id],
          source_instance_names: [source.name],
        });
      }
    };

    for (const instance of targetInstances) {
      const type = getIntegrationType(instance);
      const source = {
        id: instance.id as string,
        name: (instance.name as string) || (instance.instance_name as string),
      };

      try {
        if (type === 'whatsapp-cloud') {
          try {
            const synced = await whatsappInstanceService.syncTemplatesForCoexInstance(
              req.user!.tenantId,
              instance.id as string,
              instance.instance_name as string
            );
            mergeTemplates(synced.templates, source);
          } catch {
            mergeTemplates(
              await listMessageTemplatesForInstance(instance.instance_name as string),
              source
            );
          }
        } else if (type === 'datacrazy') {
          const creds = await resolveDatacrazyMetaCredentials({
            settings: (instance.settings as Record<string, unknown> | null) ?? null,
          });
          if (!creds) continue;
          mergeTemplates(
            await listMessageTemplatesWithCredentials({
              accessToken: creds.accessToken,
              wabaId: creds.wabaId,
            }),
            source
          );
        }
      } catch (err) {
        console.warn(
          `[WhatsApp] templates (${source.name}):`,
          err instanceof Error ? err.message : err
        );
      }
    }

    // Fallback: conta Meta global do .env se nada veio das instâncias
    if (byKey.size === 0) {
      const fallback = await listMessageTemplates();
      mergeTemplates(fallback, { id: 'env', name: 'Cloud API (.env)' });
    }

    res.json({
      success: true,
      data: [...byKey.values()],
    });
  })
);

router.post(
  '/messages/send-template',
  validate(sendTemplateMessageSchema),
  asyncHandler(async (req: Request, res: Response) => {
    const {
      conversation_id,
      template_name,
      language,
      header_params = [],
      body_params = [],
    } = req.body as {
      conversation_id: string;
      template_name: string;
      language: string;
      header_params?: string[];
      body_params?: string[];
    };

    const conversation = await loadConversationForRequest(
      req,
      conversation_id,
      req.body.instance_id as string | undefined
    );

    const instance = getConversationInstance(conversation) as {
      instance_name: string;
      integration_type?: string;
      settings?: Record<string, unknown>;
    };
    if (!instance?.instance_name) throw new Error('Instância WhatsApp não encontrada');

    const isCloud = getIntegrationType(instance) === 'whatsapp-cloud';
    const isDatacrazy = getIntegrationType(instance) === 'datacrazy';
    if (!isCloud && !isDatacrazy) {
      throw new Error('Envio de template Meta disponível apenas em conexões Cloud API / Datacrazy');
    }

    const number = resolveSendRecipient(conversation.remote_jid);
    const phone = (conversation.contact_phone as string) || number;

    const components: Record<string, unknown>[] = [];
    if (header_params.length) {
      components.push({
        type: 'header',
        parameters: header_params.map((text) => ({
          type: 'text',
          text: String(text || '').trim() || '-',
        })),
      });
    }
    if (body_params.length) {
      components.push({
        type: 'body',
        parameters: body_params.map((text) => ({
          type: 'text',
          text: String(text || '').trim() || '-',
        })),
      });
    }

    let metaCreds: { accessToken: string; phoneNumberId: string } | undefined;
    if (isDatacrazy) {
      const creds = await resolveDatacrazyMetaCredentials({
        settings: (instance.settings as Record<string, unknown> | null) ?? null,
      });
      if (!creds?.phoneNumberId) {
        throw new Error('Credenciais Meta da conexão Datacrazy incompletas para enviar template');
      }
      metaCreds = { accessToken: creds.accessToken, phoneNumberId: creds.phoneNumberId };
    }

    let metaResult;
    try {
      metaResult = await sendMetaTemplateMessage(
        phone,
        { name: template_name, language },
        components,
        metaCreds
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha ao enviar template';
      if (isMetaAuthError(msg)) throw new Error(metaAuthErrorMessage());
      throw err;
    }

    let templates: MetaTemplate[] = [];
    if (isCloud) {
      templates = await listMessageTemplatesForInstance(instance.instance_name as string);
    } else if (metaCreds) {
      const creds = await resolveDatacrazyMetaCredentials({
        settings: (instance.settings as Record<string, unknown> | null) ?? null,
      });
      if (creds?.wabaId) {
        templates = await listMessageTemplatesWithCredentials({
          accessToken: metaCreds.accessToken,
          wabaId: creds.wabaId,
        });
      }
    }
    const matched = templates.find(
      (t) => t.name === template_name && t.language === language
    ) || templates.find((t) => t.name === template_name);

    let preview = formatTemplatePreview(
      matched || { name: template_name, header: undefined, body: undefined, footer: undefined }
    );
    // Substitui placeholders simples na ordem
    const allParams = [...header_params, ...body_params];
    let paramIdx = 0;
    preview = preview.replace(/\{\{[^}]*\}\}/g, () => {
      const value = allParams[paramIdx++];
      return value ?? '';
    });
    if (!preview.trim()) preview = `[Template] ${template_name}`;

    const { data: message } = await db
      .from('messages')
      .insert({
        tenant_id: req.user!.tenantId,
        conversation_id,
        instance_id: conversation.instance_id,
        external_id: metaResult.messageId,
        direction: 'outbound',
        type: 'text',
        content: preview,
        sent_by: req.user!.userId,
        status: 'sent',
        metadata: {
          template_name,
          template_language: language,
          header_params,
          body_params,
        },
      })
      .select()
      .single();

    await db
      .from('conversations')
      .update({
        last_message_at: new Date().toISOString(),
        last_message_preview: preview.slice(0, 100),
        updated_at: new Date().toISOString(),
        ...(conversation.status === 'pending'
          ? { status: 'open', assigned_to: req.user!.userId }
          : {}),
      })
      .eq('id', conversation_id)
      .eq('tenant_id', req.user!.tenantId);

    emitWhatsAppMessage({
      tenantId: req.user!.tenantId,
      instanceId: conversation.instance_id as string,
      conversationId: conversation_id,
      direction: 'outbound',
      messageId: message?.id,
    });

    res.json({ success: true, data: message });
  })
);

router.get(
  '/conversations/:id/flow-session',
  asyncHandler(async (req: Request, res: Response) => {
    const conversationId = String(req.params.id);
    await loadConversationForRequest(
      req,
      conversationId,
      typeof req.query.instance_id === 'string' ? req.query.instance_id : undefined
    );
    const data = await automationExecutor.getConversationFlowSession(
      req.user!.tenantId,
      conversationId
    );
    res.json({ success: true, data });
  })
);

router.post(
  '/conversations/:id/flow-session/pause',
  asyncHandler(async (req: Request, res: Response) => {
    const conversationId = String(req.params.id);
    await loadConversationForRequest(
      req,
      conversationId,
      req.body.instance_id as string | undefined
    );
    const data = await automationExecutor.pauseConversationFlow(
      req.user!.tenantId,
      conversationId
    );
    res.json({ success: true, data });
  })
);

router.post(
  '/conversations/:id/flow-session/resume',
  asyncHandler(async (req: Request, res: Response) => {
    const conversationId = String(req.params.id);
    await loadConversationForRequest(
      req,
      conversationId,
      req.body.instance_id as string | undefined
    );
    const data = await automationExecutor.resumeConversationFlow(
      req.user!.tenantId,
      conversationId
    );
    res.json({ success: true, data });
  })
);

router.post(
  '/conversations/:id/flow-session/stop',
  asyncHandler(async (req: Request, res: Response) => {
    const conversationId = String(req.params.id);
    await loadConversationForRequest(
      req,
      conversationId,
      req.body.instance_id as string | undefined
    );
    const data = await automationExecutor.stopConversationFlow(
      req.user!.tenantId,
      conversationId
    );
    res.json({ success: true, data });
  })
);

router.post(
  '/conversations/:id/flow-session/start',
  asyncHandler(async (req: Request, res: Response) => {
    const conversationId = String(req.params.id);
    await loadConversationForRequest(
      req,
      conversationId,
      req.body.instance_id as string | undefined
    );
    const kind = String(req.body?.kind || '').trim();
    if (!kind) throw new Error('Informe o fluxo (kind)');
    const data = await automationExecutor.startConversationFlow(
      req.user!.tenantId,
      conversationId,
      kind
    );
    res.json({ success: true, data });
  })
);

router.post(
  '/conversations/:id/trigger-welcome',
  asyncHandler(async (req: Request, res: Response) => {
    const conversationId = String(req.params.id);
    await loadConversationForRequest(
      req,
      conversationId,
      req.body.instance_id as string | undefined
    );
    const data = await automationExecutor.triggerWelcomeForConversation(
      req.user!.tenantId,
      conversationId
    );
    res.json({ success: true, data });
  })
);

router.post(
  '/conversations/:id/trigger-approval',
  asyncHandler(async (req: Request, res: Response) => {
    const conversationId = String(req.params.id);
    await loadConversationForRequest(
      req,
      conversationId,
      req.body.instance_id as string | undefined
    );
    const data = await automationExecutor.triggerCreditApprovalForConversation(
      req.user!.tenantId,
      conversationId
    );
    res.json({ success: true, data });
  })
);

router.post(
  '/conversations/:id/analyze-credit',
  asyncHandler(async (req: Request, res: Response) => {
    const conversationId = String(req.params.id);
    await loadConversationForRequest(
      req,
      conversationId,
      (req.body?.instance_id || req.query.instance_id) as string | undefined
    );
    const data = await creditAnalysisService.analyzeConversation({
      tenantId: req.user!.tenantId,
      conversationId,
      userId: req.user!.userId,
      role: req.user!.role,
    });
    res.json({ success: true, data });
  })
);

router.post(
  '/conversations/:id/trigger-rejection',
  asyncHandler(async (req: Request, res: Response) => {
    const conversationId = String(req.params.id);
    await loadConversationForRequest(
      req,
      conversationId,
      req.body.instance_id as string | undefined
    );
    const data = await automationExecutor.triggerCreditRejectionForConversation(
      req.user!.tenantId,
      conversationId
    );
    res.json({ success: true, data });
  })
);

router.post(
  '/conversations/:id/convert-crm',
  validate(convertConversationSchema),
  asyncHandler(async (req: Request, res: Response) => {
    const conversationId = String(req.params.id);
    await loadConversationForRequest(
      req,
      conversationId,
      req.body.instance_id as string | undefined
    );
    const result = await whatsappService.convertToCrm(
      req.user!.tenantId,
      req.user!.userId,
      conversationId,
      req.body
    );
    res.status(201).json({ success: true, data: result });
  })
);

router.post(
  '/conversations/:id/assign',
  asyncHandler(async (req: Request, res: Response) => {
    const conversationId = String(req.params.id);
    await loadConversationForRequest(
      req,
      conversationId,
      req.body.instance_id as string | undefined
    );
    const { user_id } = req.body;
    const { data } = await db
      .from('conversations')
      .update({ assigned_to: user_id || req.user!.userId, status: 'open' })
      .eq('id', conversationId)
      .eq('tenant_id', req.user!.tenantId)
      .select()
      .single();

    res.json({ success: true, data });
  })
);

router.post(
  '/conversations/:id/close',
  asyncHandler(async (req: Request, res: Response) => {
    const conversationId = String(req.params.id);
    await loadConversationForRequest(
      req,
      conversationId,
      req.body.instance_id as string | undefined
    );
    const { data } = await db
      .from('conversations')
      .update({ status: 'closed', closed_at: new Date().toISOString(), closed_by: req.user!.userId })
      .eq('id', conversationId)
      .eq('tenant_id', req.user!.tenantId)
      .select()
      .single();

    res.json({ success: true, data });
  })
);

router.delete(
  '/conversations/:id',
  asyncHandler(async (req: Request, res: Response) => {
    const conversationId = String(req.params.id);
    await loadConversationForRequest(
      req,
      conversationId,
      typeof req.query.instance_id === 'string' ? req.query.instance_id : undefined
    );

    const { data, error } = await db
      .from('conversations')
      .update({
        is_archived: true,
        unread_count: 0,
        status: 'closed',
        closed_at: new Date().toISOString(),
        closed_by: req.user!.userId,
        updated_at: new Date().toISOString(),
      })
      .eq('id', conversationId)
      .eq('tenant_id', req.user!.tenantId)
      .select('id, remote_jid, instance_id')
      .single();

    if (error) throw new Error(error.message || 'Erro ao excluir conversa');

    try {
      await deleteAutomationSession(conversationId);
    } catch {
      // sessão Redis é best-effort
    }

    res.json({ success: true, data: { id: data?.id || conversationId } });
  })
);

export default router;
