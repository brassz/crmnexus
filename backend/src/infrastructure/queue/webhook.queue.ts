import { Queue, Worker, Job } from 'bullmq';
import { config } from '../../config/index.js';
import { getSupabaseAdmin } from '../database/supabase.js';
import { upsertConversationFromMessage, buildContactsNameMap } from '../../application/services/whatsapp.service.js';
import { evolutionApi } from '../evolution/evolution-api.service.js';
import { automationExecutor } from '../../application/services/automation-executor.service.js';

const connection = { url: config.redis.url, maxRetriesPerRequest: null };

export const webhookQueue = new Queue('webhook-processing', { connection });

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
      const { eventId, eventType, payload } = job.data;
      const db = getSupabaseAdmin();

      try {
        await processWebhookEvent(eventType, payload, job.data);

        await db
          .from('webhook_events')
          .update({ status: 'processed', processed_at: new Date().toISOString() })
          .eq('id', eventId);
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : 'Unknown error';
        const retryCount = job.attemptsMade;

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
    },
    { connection, concurrency: 10 }
  );

  worker.on('failed', (job, err) => {
    console.error(`Webhook job ${job?.id} failed:`, err.message);
  });

  return worker;
}

async function processWebhookEvent(
  eventType: string,
  payload: Record<string, unknown>,
  jobData: WebhookJobData
) {
  const db = getSupabaseAdmin();
  const normalizedEvent = eventType.toLowerCase().replace(/_/g, '.');

  switch (normalizedEvent) {
    case 'messages.upsert':
    case 'messages.set': {
      const raw = payload.data;
      const messages = Array.isArray(raw) ? raw : raw ? [raw] : [];

      const { data: instance } = await db
        .from('whatsapp_instances')
        .select('*')
        .eq('id', jobData.instanceId!)
        .single();

      if (!instance) break;

      let contactsCache: Map<string, string> | undefined;
      try {
        const contacts = await evolutionApi.findContacts(instance.instance_name);
        contactsCache = buildContactsNameMap(contacts);
      } catch {
        // segue sem cache — resolveContactInfo busca perfil direto
      }

      for (const msg of messages) {
        const message = msg as { key?: { fromMe?: boolean }; message?: Record<string, unknown> };
        const result = await upsertConversationFromMessage(instance, msg as never, contactsCache);
        if (!result?.isInbound || !result.isNewMessage) continue;

        // Ignora eco de mensagens enviadas pela própria automação
        if (message.key?.fromMe) continue;

        try {
          await automationExecutor.handleInboundMessage({
            tenantId: instance.tenant_id,
            instanceId: instance.id,
            instanceName: instance.instance_name,
            conversationId: result.conversationId,
            messageContent: result.content,
          });
        } catch (err) {
          console.warn('[Automation]', err instanceof Error ? err.message : err);
        }
      }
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
