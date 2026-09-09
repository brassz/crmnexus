import { Queue, Worker, Job } from 'bullmq';
import { config } from '../../config/index.js';
import { getSupabaseAdmin } from '../database/supabase.js';
import { upsertConversationFromMessage, WhatsAppService } from '../../application/services/whatsapp.service.js';
import { evolutionApi } from '../evolution/evolution-api.service.js';
import { automationExecutor } from '../../application/services/automation-executor.service.js';

const connection = { url: config.redis.url, maxRetriesPerRequest: null };

export const webhookQueue = new Queue('webhook-processing', { connection });

export const EVOLUTION_WEBHOOK_EVENTS = [
  'MESSAGES_UPSERT',
  'CONNECTION_UPDATE',
  'QRCODE_UPDATED',
  'MESSAGES_UPDATE',
];

export interface WebhookJobData {
  eventId: string;
  tenantId?: string;
  instanceId?: string;
  eventType: string;
  payload: Record<string, unknown>;
}

export function startWebhookWorker() {
  const worker = new Worker(
    'webhook-processing',
    async (job: Job<WebhookJobData>) => {
      await handleQueuedWebhook(job.data);
    },
    { connection, concurrency: 10 }
  );

  worker.on('failed', (job, err) => {
    console.error(`Webhook job ${job?.id} failed:`, err.message);
  });

  worker.on('error', (err) => {
    console.error('Webhook worker error:', err.message);
  });

  return worker;
}

async function handleQueuedWebhook(data: WebhookJobData) {
  const db = getSupabaseAdmin();
  const { eventId, eventType, payload } = data;

  await db
    .from('webhook_events')
    .update({ status: 'retrying' })
    .eq('id', eventId)
    .in('status', ['pending', 'retrying']);

  try {
    await processWebhookEvent(eventType, payload, data);

    await db
      .from('webhook_events')
      .update({ status: 'processed', processed_at: new Date().toISOString() })
      .eq('id', eventId);
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    const { data: current } = await db
      .from('webhook_events')
      .select('retry_count')
      .eq('id', eventId)
      .maybeSingle();
    const retryCount = (current?.retry_count || 0) + 1;

    await db
      .from('webhook_events')
      .update({
        status: retryCount >= 3 ? 'failed' : 'retrying',
        retry_count: retryCount,
        error_message: errorMessage,
      })
      .eq('id', eventId);

    throw error;
  }
}

export async function processWebhookEvent(
  eventType: string,
  payload: Record<string, unknown>,
  jobData: WebhookJobData
) {
  const db = getSupabaseAdmin();
  const normalizedEvent = eventType.toLowerCase().replace(/_/g, '.');

  switch (normalizedEvent) {
    case 'messages.upsert':
    case 'messages.set': {
      const raw = payload.data ?? (payload.key ? payload : null);
      let messages: unknown[] = [];
      if (Array.isArray(raw)) {
        messages = raw;
      } else if (raw && typeof raw === 'object') {
        const obj = raw as Record<string, unknown>;
        messages = Array.isArray(obj.messages) ? obj.messages : [raw];
      }

      let instance: Record<string, unknown> | null = null;
      if (jobData.instanceId) {
        const { data } = await db
          .from('whatsapp_instances')
          .select('*')
          .eq('id', jobData.instanceId)
          .maybeSingle();
        instance = data;
      }
      if (!instance) {
        const name = String(payload.instance || '');
        if (name) {
          const { data } = await db
            .from('whatsapp_instances')
            .select('*')
            .eq('instance_name', name)
            .maybeSingle();
          instance = data;
        }
      }

      if (!instance) {
        console.warn('[Webhook] instância não encontrada para', jobData.instanceId, payload.instance);
        break;
      }

      let automationError: unknown;
      for (const msg of messages) {
        const message = msg as { key?: { fromMe?: boolean; id?: string } };
        const result = await upsertConversationFromMessage(
          {
            id: String(instance.id),
            tenant_id: String(instance.tenant_id),
            instance_name: String(instance.instance_name),
          },
          msg as never,
          undefined,
          { skipRemoteLookup: true }
        );
        if (!result?.isInbound || message.key?.fromMe) continue;

        try {
          await automationExecutor.handleInboundMessage({
            tenantId: String(instance.tenant_id),
            instanceId: String(instance.id),
            instanceName: String(instance.instance_name),
            conversationId: result.conversationId,
            messageContent: result.content,
            eventId: jobData.eventId,
            externalId: message.key?.id,
          });
        } catch (err) {
          console.warn('[Automation]', err instanceof Error ? err.message : err);
          automationError = err;
        }
      }
      if (automationError) throw automationError;
      break;
    }

    case 'connection.update': {
      const data = payload.data as Record<string, unknown> | undefined;
      const state = (data?.state || data?.connection) as string;
      const statusMap: Record<string, string> = {
        open: 'connected',
        close: 'disconnected',
        connecting: 'connecting',
      };

      if (jobData.instanceId && state) {
        await db
          .from('whatsapp_instances')
          .update({
            status: statusMap[state] || 'disconnected',
            last_connected_at: state === 'open' ? new Date().toISOString() : undefined,
          })
          .eq('id', jobData.instanceId);
      }
      break;
    }

    case 'qrcode.updated': {
      const data = payload.data as Record<string, unknown> | undefined;
      const qr = data?.qrcode as { base64?: string } | undefined;
      const qrBase64 = qr?.base64 || (data?.base64 as string);
      if (jobData.instanceId && qrBase64) {
        await db
          .from('whatsapp_instances')
          .update({ status: 'qr_code', qr_code: qrBase64 })
          .eq('id', jobData.instanceId);
      }
      break;
    }
  }
}

export async function enqueueWebhookEvent(data: WebhookJobData) {
  await webhookQueue.add('process-webhook', data, {
    attempts: 3,
    backoff: { type: 'exponential', delay: 2000 },
  });
}

export async function enqueueOrProcessWebhook(data: WebhookJobData) {
  await handleQueuedWebhook(data);
}

export async function ingestWebhook(instanceName: string, payload: Record<string, unknown>) {
  const db = getSupabaseAdmin();
  const eventType = String(payload.event || payload.type || 'unknown');
  const lookupName = instanceName || String(payload.instance || '');

  let instance: { id: string; tenant_id: string } | null = null;
  if (lookupName) {
    const { data } = await db
      .from('whatsapp_instances')
      .select('id, tenant_id')
      .eq('instance_name', lookupName)
      .maybeSingle();
    instance = data;
  }

  if (!instance && payload.instance && payload.instance !== lookupName) {
    const { data } = await db
      .from('whatsapp_instances')
      .select('id, tenant_id')
      .eq('instance_name', String(payload.instance))
      .maybeSingle();
    instance = data;
  }

  const { data: event, error } = await db
    .from('webhook_events')
    .insert({
      tenant_id: instance?.tenant_id,
      instance_id: instance?.id,
      event_type: eventType,
      payload,
      status: 'pending',
    })
    .select()
    .single();

  if (error || !event) {
    console.warn('[Webhook] falha ao gravar evento:', error?.message);
    return;
  }

  try {
    await handleQueuedWebhook({
      eventId: event.id,
      tenantId: instance?.tenant_id,
      instanceId: instance?.id,
      eventType,
      payload,
    });
  } catch (err) {
    console.warn('[Webhook] processamento:', err instanceof Error ? err.message : err);
  }
}

export async function recoverPendingWebhookEvents() {
  const db = getSupabaseAdmin();
  const stuckBefore = new Date(Date.now() - 20_000).toISOString();

  const { data: pending, error } = await db
    .from('webhook_events')
    .select('*')
    .in('status', ['pending', 'retrying'])
    .lt('created_at', stuckBefore)
    .order('created_at', { ascending: true })
    .limit(25);

  if (error) {
    console.warn('[Webhook] recovery query:', error.message);
    return;
  }

  for (const event of pending || []) {
    const ageMs = Date.now() - new Date(event.created_at).getTime();
    if (event.status === 'retrying' && ageMs < 90_000) continue;
    if ((event.retry_count || 0) >= (event.max_retries || 3) && event.status !== 'pending') {
      await db.from('webhook_events').update({ status: 'failed' }).eq('id', event.id);
      continue;
    }

    const { data: claimed } = await db
      .from('webhook_events')
      .update({ status: 'retrying', retry_count: (event.retry_count || 0) + 1 })
      .eq('id', event.id)
      .in('status', ['pending', 'retrying'])
      .select('id')
      .maybeSingle();

    if (!claimed) continue;

    try {
      await processWebhookEvent(event.event_type, event.payload as Record<string, unknown>, {
        eventId: event.id,
        tenantId: event.tenant_id,
        instanceId: event.instance_id,
        eventType: event.event_type,
        payload: event.payload as Record<string, unknown>,
      });
      await db
        .from('webhook_events')
        .update({ status: 'processed', processed_at: new Date().toISOString() })
        .eq('id', event.id);
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'Unknown error';
      await db
        .from('webhook_events')
        .update({
          status: 'pending',
          error_message: errorMessage,
        })
        .eq('id', event.id);
      console.warn('[Webhook] recovery failed', event.id, errorMessage);
    }
  }
}

export function startWebhookRecovery() {
  const tick = () => {
    recoverPendingWebhookEvents().catch((err) => {
      console.warn('[Webhook] recovery:', err instanceof Error ? err.message : err);
    });
  };
  setTimeout(tick, 8000);
  setInterval(tick, 15000);
}

const RECENT_INBOUND_MS = 5 * 60 * 1000;

function extractLastMessage(chat: Record<string, unknown>) {
  const direct = chat.lastMessage || chat.lastMsg || chat.last_message;
  if (direct && typeof direct === 'object') return direct as Record<string, unknown>;
  const messages = chat.messages;
  if (Array.isArray(messages) && messages.length) {
    return messages[messages.length - 1] as Record<string, unknown>;
  }
  return null;
}

function messageTimestampMs(msg: Record<string, unknown>): number {
  const ts = msg.messageTimestamp ?? msg.message_timestamp;
  if (typeof ts === 'number') return ts > 1e12 ? ts : ts * 1000;
  if (typeof ts === 'string') {
    const asNum = Number(ts);
    if (!Number.isNaN(asNum) && asNum > 0) return asNum > 1e12 ? asNum : asNum * 1000;
    const parsed = Date.parse(ts);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  return 0;
}

async function isEvolutionConnected(instanceName: string): Promise<boolean> {
  try {
    const status = await evolutionApi.getInstanceStatus(instanceName) as Record<string, unknown>;
    const nested = (status.instance || status) as Record<string, unknown>;
    const state = String(nested.state || nested.status || status.state || '').toLowerCase();
    return state === 'open' || state === 'connected';
  } catch {
    return false;
  }
}

const whatsappService = new WhatsAppService();

export async function pollRecentInboundForAutomations() {
  await whatsappService.syncLinkedEvolutionInstances();

  const db = getSupabaseAdmin();
  const { data: instances, error } = await db
    .from('whatsapp_instances')
    .select('*');

  if (error || !instances?.length) return;

  const cutoff = Date.now() - RECENT_INBOUND_MS;

  for (const instance of instances) {
    const liveConnected = await isEvolutionConnected(instance.instance_name);
    if (liveConnected && instance.status !== 'connected') {
      await db.from('whatsapp_instances').update({
        status: 'connected',
        last_connected_at: new Date().toISOString(),
      }).eq('id', instance.id);
    }

    let chats: Record<string, unknown>[] = [];
    try {
      chats = await evolutionApi.findChats(instance.instance_name) as Record<string, unknown>[];
    } catch (err) {
      console.warn('[Automation] poll chats:', err instanceof Error ? err.message : err);
      continue;
    }

    let historyLookups = 0;
    for (const chat of chats.slice(0, 40)) {
      const lastMsg = extractLastMessage(chat);
      const key = lastMsg?.key as { id?: string; fromMe?: boolean; remoteJid?: string } | undefined;
      const remoteJid = String(
        (chat.remoteJid || chat.id || key?.remoteJid || '') as string
      );

      const candidates: Record<string, unknown>[] = [];
      if (lastMsg?.key) candidates.push(lastMsg);

      const ts = lastMsg ? messageTimestampMs(lastMsg) : 0;
      const needsHistory = !lastMsg?.key || (ts >= cutoff && Boolean(key?.fromMe)) || ts === 0;
      if (needsHistory && remoteJid && historyLookups < 12) {
        historyLookups += 1;
        try {
          const history = await evolutionApi.findMessages(instance.instance_name, remoteJid, 8);
          candidates.push(...(history as Record<string, unknown>[]));
        } catch {
          // lastMessage já é suficiente quando existe
        }
      }

      for (const msg of candidates) {
        const msgKey = msg.key as { id?: string; fromMe?: boolean } | undefined;
        if (!msgKey || msgKey.fromMe) continue;
        const msgTs = messageTimestampMs(msg);
        if (msgTs && msgTs < cutoff) continue;

        const result = await upsertConversationFromMessage(instance, msg as never, undefined, {
          skipRemoteLookup: true,
        });
        if (!result?.isInbound || !result.isNewMessage) continue;

        try {
          await automationExecutor.handleInboundMessage({
            tenantId: instance.tenant_id,
            instanceId: instance.id,
            instanceName: instance.instance_name,
            conversationId: result.conversationId,
            messageContent: result.content,
            eventId: `poll:${instance.id}:${msgKey.id}`,
            externalId: msgKey.id,
          });
        } catch (err) {
          console.warn('[Automation] poll:', err instanceof Error ? err.message : err);
        }
      }
    }
  }
}

export function startInboundAutomationPoll() {
  const tick = () => {
    pollRecentInboundForAutomations().catch((err) => {
      console.warn('[Automation] poll:', err instanceof Error ? err.message : err);
    });
  };
  setTimeout(tick, 5000);
  setInterval(tick, 10000);
}

export async function reregisterInstanceWebhooks(opts?: { quiet?: boolean }) {
  const db = getSupabaseAdmin();
  const { data: instances, error } = await db
    .from('whatsapp_instances')
    .select('id, instance_name, status, settings');

  if (error) {
    console.warn('[Webhook] list instances:', error.message);
    return;
  }

  for (const instance of instances || []) {
    const settings = (instance.settings || {}) as { source?: string; provider?: string };
    if (settings.source === 'evolution-sync' || settings.provider === 'datacrazy') {
      continue;
    }

    const webhookUrl = `${config.webhookBaseUrl}/api/whatsapp/webhook/${instance.instance_name}`;
    try {
      await evolutionApi.setWebhook(instance.instance_name, webhookUrl, EVOLUTION_WEBHOOK_EVENTS);
      if (!opts?.quiet) {
        console.log(`[Webhook] registrado ${instance.instance_name} -> ${webhookUrl}`);
      }
    } catch (err) {
      console.warn(
        `[Webhook] falha ao registrar ${instance.instance_name}:`,
        err instanceof Error ? err.message : err
      );
    }
  }
}
