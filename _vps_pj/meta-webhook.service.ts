import { getSupabaseAdmin } from '../../infrastructure/database/supabase.js';
import { config } from '../../config/index.js';
import { enqueueWebhookEvent } from '../../infrastructure/queue/webhook.queue.js';
import {
  brazilianPhoneVariants,
  downloadMetaMedia,
  formatMetaRecipient,
} from '../../infrastructure/meta/meta-cloud.service.js';
import { mapMetaStatusToDelivery, updateMessageDeliveryStatus } from './whatsapp.service.js';

type MetaMediaPayload = {
  id?: string;
  mime_type?: string;
  caption?: string;
  filename?: string;
  sha256?: string;
};

type MetaInboundMessage = {
  from?: string;
  to?: string;
  id?: string;
  timestamp?: string;
  type?: string;
  text?: { body?: string };
  button?: { text?: string; payload?: string };
  interactive?: {
    button_reply?: { title?: string; id?: string };
    list_reply?: { title?: string; id?: string };
  };
  image?: MetaMediaPayload;
  video?: MetaMediaPayload;
  audio?: MetaMediaPayload;
  document?: MetaMediaPayload;
  sticker?: MetaMediaPayload;
};

type MetaWebhookBody = {
  object?: string;
  entry?: Array<{
    id?: string;
    changes?: Array<{
      field?: string;
      value?: {
        messaging_product?: string;
        metadata?: { phone_number_id?: string; display_phone_number?: string };
        contacts?: Array<{ profile?: { name?: string }; wa_id?: string }>;
        messages?: MetaInboundMessage[];
        message_echoes?: MetaInboundMessage[];
        statuses?: Array<{
          id?: string;
          status?: string;
          timestamp?: string;
          recipient_id?: string;
          errors?: Array<{ code?: number; title?: string; message?: string }>;
        }>;
      };
    }>;
  }>;
};

const MEDIA_TYPES = new Set(['image', 'video', 'audio', 'document', 'sticker']);
const TEXT_TYPES = new Set(['text', 'button', 'interactive']);

function extractMessageText(msg: MetaInboundMessage): string {
  if (msg.text?.body) return msg.text.body;
  if (msg.button?.text) return msg.button.text;
  if (msg.interactive?.button_reply?.title) return msg.interactive.button_reply.title;
  if (msg.interactive?.list_reply?.title) return msg.interactive.list_reply.title;
  return '';
}

function getMetaMediaPayload(msg: MetaInboundMessage): MetaMediaPayload | null {
  if (msg.type === 'image') return msg.image || null;
  if (msg.type === 'video') return msg.video || null;
  if (msg.type === 'audio') return msg.audio || null;
  if (msg.type === 'document') return msg.document || null;
  if (msg.type === 'sticker') return msg.sticker || null;
  return null;
}

function buildEvolutionMessageFromMeta(
  msg: MetaInboundMessage,
  media?: { dataUrl: string; mimeType: string }
): { message: Record<string, unknown>; messageType: string; content: string } {
  if (msg.type && MEDIA_TYPES.has(msg.type)) {
    const payload = getMetaMediaPayload(msg);
    const caption = payload?.caption?.trim() || '';
    const mimeType = media?.mimeType || payload?.mime_type || 'application/octet-stream';
    const fileName = payload?.filename;

    if (msg.type === 'image' || msg.type === 'sticker') {
      const key = msg.type === 'sticker' ? 'stickerMessage' : 'imageMessage';
      return {
        messageType: key,
        content: caption || (msg.type === 'sticker' ? '[sticker]' : ''),
        message: {
          [key]: {
            caption,
            mimetype: mimeType,
            fileName,
            url: media?.dataUrl,
          },
        },
      };
    }

    if (msg.type === 'video') {
      return {
        messageType: 'videoMessage',
        content: caption,
        message: {
          videoMessage: {
            caption,
            mimetype: mimeType,
            fileName,
            url: media?.dataUrl,
          },
        },
      };
    }

    if (msg.type === 'audio') {
      return {
        messageType: 'audioMessage',
        content: '',
        message: {
          audioMessage: {
            mimetype: mimeType,
            fileName,
            url: media?.dataUrl,
          },
        },
      };
    }

    return {
      messageType: 'documentMessage',
      content: caption || fileName || 'documento',
      message: {
        documentMessage: {
          caption,
          mimetype: mimeType,
          fileName: fileName || 'documento',
          url: media?.dataUrl,
        },
      },
    };
  }

  const content = extractMessageText(msg);
  return {
    messageType: 'conversation',
    content,
    message: { conversation: content },
  };
}

async function resolveInboundTargets(fromPhone: string) {
  const db = getSupabaseAdmin();
  const instanceName = config.whatsapp.cloud.instanceName;
  if (!instanceName) return [];

  const normalized = formatMetaRecipient(fromPhone);
  const variants = brazilianPhoneVariants(normalized);
  const jidVariants = variants.map((v) => `${v}@s.whatsapp.net`);

  const { data: instances } = await db
    .from('whatsapp_instances')
    .select('id, tenant_id')
    .eq('instance_name', instanceName);

  if (!instances?.length) return [];

  for (const instance of instances) {
    const { data: conv } = await db
      .from('conversations')
      .select('id, tenant_id, instance_id')
      .eq('tenant_id', instance.tenant_id)
      .eq('instance_id', instance.id)
      .or([...jidVariants.map((j) => `remote_jid.eq.${j}`), ...variants.map((v) => `contact_phone.eq.${v}`)].join(','))
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (conv) {
      return [{ tenantId: conv.tenant_id as string, instanceId: conv.instance_id as string }];
    }
  }

  const preferredSlug = config.whatsapp.cloud.tenantSlugs[0];
  if (preferredSlug) {
    const { data: tenant } = await db.from('tenants').select('id').eq('slug', preferredSlug).maybeSingle();
    const match = instances.find((row) => row.tenant_id === tenant?.id) || instances[0];
    if (match) return [{ tenantId: match.tenant_id as string, instanceId: match.id as string }];
  }

  const first = instances[0];
  return [{ tenantId: first.tenant_id as string, instanceId: first.id as string }];
}

async function processMetaDeliveryStatuses(
  statuses: Array<{
    id?: string;
    status?: string;
    errors?: Array<{ code?: number; title?: string; message?: string }>;
  }>
) {
  for (const item of statuses) {
    if (!item.id || !item.status) continue;

    const mappedStatus = mapMetaStatusToDelivery(item.status);
    if (!mappedStatus) continue;

    const errorDetail = item.errors?.[0];
    const updated = await updateMessageDeliveryStatus({
      externalId: item.id,
      status: mappedStatus,
      errorCode: errorDetail?.code,
      errorTitle: errorDetail?.title,
      errorMessage: errorDetail?.message,
    });

    if (mappedStatus === 'failed') {
      console.warn(
        `[WhatsApp] entrega falhou (${item.id})${updated ? '' : ' — msg não encontrada'}:`,
        errorDetail?.code,
        errorDetail?.title || errorDetail?.message || item.status
      );
    }
  }
}

/**
 * Constrói o payload no formato Evolution e enfileira para o pipeline comum
 * (upsertConversationFromMessage), que persiste inbound/outbound.
 *
 * @param partnerPhone telefone do contato (cliente) — inbound usa `from`, echo usa `to`
 * @param fromMe true quando a mensagem foi enviada pela empresa fora do CRM (echo)
 */
async function enqueueMetaMessage(params: {
  msg: MetaInboundMessage;
  partnerPhone: string;
  fromMe: boolean;
  pushName?: string;
}): Promise<void> {
  const { msg, partnerPhone, fromMe, pushName } = params;
  if (!msg.id || !msg.type) return;

  const isMedia = MEDIA_TYPES.has(msg.type);
  const isTextLike = TEXT_TYPES.has(msg.type);
  if (!isMedia && !isTextLike) return;

  const targets = await resolveInboundTargets(partnerPhone);
  if (!targets.length) return;

  // Evita baixar mídia / enfileirar de novo se a mensagem Meta já existe
  const db = getSupabaseAdmin();
  for (const target of targets) {
    const { data: existing } = await db
      .from('messages')
      .select('id')
      .eq('instance_id', target.instanceId)
      .eq('external_id', msg.id)
      .maybeSingle();
    if (existing) return;
  }

  let mediaDownload: { dataUrl: string; mimeType: string } | undefined;
  if (isMedia) {
    const mediaPayload = getMetaMediaPayload(msg);
    if (!mediaPayload?.id) {
      console.warn(`[WhatsApp] mídia Meta sem id (tipo=${msg.type}, msg=${msg.id})`);
      return;
    }
    try {
      const downloaded = await downloadMetaMedia(mediaPayload.id);
      mediaDownload = { dataUrl: downloaded.dataUrl, mimeType: downloaded.mimeType };
    } catch (err) {
      console.error(
        `[WhatsApp] falha ao baixar mídia Meta ${mediaPayload.id}:`,
        err instanceof Error ? err.message : err
      );
      return;
    }
  }

  const built = buildEvolutionMessageFromMeta(msg, mediaDownload);
  if (!isMedia && !built.content) return;

  const remoteJid = `${formatMetaRecipient(partnerPhone)}@s.whatsapp.net`;
  const evolutionPayload = {
    event: 'messages.upsert',
    instance: config.whatsapp.cloud.instanceName,
    data: {
      key: {
        remoteJid,
        fromMe,
        id: msg.id,
      },
      pushName,
      message: built.message,
      messageType: built.messageType,
      messageTimestamp: msg.timestamp ? parseInt(msg.timestamp, 10) : Math.floor(Date.now() / 1000),
    },
  };

  for (const target of targets) {
    const { data: event } = await db
      .from('webhook_events')
      .insert({
        tenant_id: target.tenantId,
        instance_id: target.instanceId,
        event_type: 'messages.upsert',
        payload: evolutionPayload,
        status: 'pending',
      })
      .select()
      .single();

    if (event) {
      await enqueueWebhookEvent({
        eventId: event.id,
        tenantId: target.tenantId,
        instanceId: target.instanceId,
        eventType: 'messages.upsert',
        payload: evolutionPayload,
      });
    }
  }
}

export async function processMetaCloudWebhook(body: MetaWebhookBody) {
  const phoneNumberId = config.whatsapp.cloud.metaPhoneNumberId;
  if (!body.entry?.length) return;

  for (const entry of body.entry) {
    for (const change of entry.changes || []) {
      const value = change.value;
      if (!value) continue;
      if (phoneNumberId && value.metadata?.phone_number_id && value.metadata.phone_number_id !== phoneNumberId) {
        continue;
      }

      // Mensagens enviadas pela empresa fora do CRM (WhatsApp Business app / device):
      // chegam via smb_message_echoes e devem aparecer como outbound.
      if (change.field === 'smb_message_echoes') {
        const echoes = value.message_echoes || [];
        console.log(`[WhatsApp] smb_message_echoes recebidos: ${echoes.length}`);
        for (const echo of echoes) {
          if (!echo.to) {
            console.warn('[WhatsApp] echo sem campo to — ignorado', echo.id);
            continue;
          }
          if (echo.type === 'revoke' || echo.type === 'edit') {
            console.log(`[WhatsApp] echo ${echo.type} ignorado por enquanto (${echo.id})`);
            continue;
          }
          try {
            await enqueueMetaMessage({ msg: echo, partnerPhone: echo.to, fromMe: true });
          } catch (err) {
            console.error(
              '[WhatsApp] falha ao processar smb_message_echo:',
              echo.id,
              err instanceof Error ? err.message : err
            );
          }
        }
        continue;
      }

      if (change.field !== 'messages') continue;

      if (value.statuses?.length) {
        await processMetaDeliveryStatuses(value.statuses);
      }

      if (!value.messages?.length) continue;

      const contactName = value.contacts?.[0]?.profile?.name;

      for (const msg of value.messages) {
        if (!msg.from) continue;
        await enqueueMetaMessage({
          msg,
          partnerPhone: msg.from,
          fromMe: false,
          pushName: contactName,
        });
      }
    }
  }
}
