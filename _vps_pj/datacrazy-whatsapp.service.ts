import { getSupabaseAdmin } from '../../infrastructure/database/supabase.js';
import { config } from '../../config/index.js';
import { emitWhatsAppMessage } from '../../infrastructure/realtime/socket.js';
import {
  datacrazyApi,
  type DatacrazyConversation,
  type DatacrazyInstance,
  type DatacrazyMessage,
} from '../../infrastructure/datacrazy/datacrazy-api.service.js';
import { getIntegrationType } from './whatsapp-access.service.js';

const DATACRAZY_JID_PREFIX = 'datacrazy:';

function normalizePhone(raw?: string | null): string {
  return String(raw || '').replace(/\D/g, '');
}

export function buildDatacrazyRemoteJid(datacrazyConversationId: string): string {
  return `${DATACRAZY_JID_PREFIX}${datacrazyConversationId}`;
}

export function parseDatacrazyConversationId(remoteJid?: string | null): string | null {
  if (!remoteJid) return null;
  if (!remoteJid.startsWith(DATACRAZY_JID_PREFIX)) return null;
  return remoteJid.slice(DATACRAZY_JID_PREFIX.length).replace(/@.*$/, '');
}

function isOutboundMessage(msg: DatacrazyMessage): boolean {
  if (msg.isInternal) return true;
  // Datacrazy: received=false = enviada por nós; received=true = do cliente
  if (msg.received === false) return true;
  if (msg.received === true) return false;
  if (msg.signature) return true;
  if (Array.isArray(msg.attendants) && msg.attendants.length > 0) return true;
  return false;
}

function previewFromMessage(msg: DatacrazyMessage): string {
  const body = (msg.body || msg.header || '').trim();
  if (body) return body.slice(0, 100);
  const att = msg.attachments?.[0];
  if (!att) return '';
  const t = String(att.type || '').toUpperCase();
  if (t === 'IMAGE') return '[Imagem]';
  if (t === 'VIDEO') return '[Vídeo]';
  if (t === 'AUDIO') return '[Áudio]';
  return att.fileName || '[Arquivo]';
}

function pickAttachmentUrl(att: {
  url?: string;
  fileUrl?: string;
  downloadUrl?: string;
  mediaUrl?: string;
}): string | undefined {
  const candidates = [att.url, att.fileUrl, att.downloadUrl, att.mediaUrl];
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim()) return c.trim();
  }
  return undefined;
}

function mapAttachmentType(msg: DatacrazyMessage): {
  type: string;
  mediaUrl?: string;
  mediaMimeType?: string;
  mediaFilename?: string;
  content: string;
} {
  const att = msg.attachments?.[0];
  const body = (msg.body || '').trim();
  if (!att) {
    return { type: 'text', content: body };
  }
  const t = String(att.type || '').toUpperCase();
  let type = 'document';
  if (t === 'IMAGE') type = 'image';
  else if (t === 'VIDEO') type = 'video';
  else if (t === 'AUDIO') type = 'audio';
  return {
    type,
    mediaUrl: pickAttachmentUrl(att),
    mediaMimeType: att.mimeType,
    mediaFilename: att.fileName,
    content: body || att.fileName || '',
  };
}

export class DatacrazyWhatsappService {
  private db = getSupabaseAdmin();
  /** Último sync bem-sucedido / tentativa por instância (anti rate-limit) */
  private syncCooldownUntil = new Map<string, number>();
  private syncInFlight = new Set<string>();
  private pollCursor = 0;

  private async getTenantSlug(tenantId: string): Promise<string | null> {
    const { data } = await this.db.from('tenants').select('slug').eq('id', tenantId).single();
    return data?.slug || null;
  }

  isAllowedForTenantSlug(slug: string | null | undefined): boolean {
    if (!slug) return false;
    return config.whatsapp.datacrazy.tenantSlugs.includes(slug);
  }

  /**
   * Atualiza status das conexões Datacrazy já linkadas.
   * Não recria após deslink — link só via Settings / link-datacrazy.
   */
  async ensureLinkedInstance(tenantId: string) {
    if (!datacrazyApi.isConfigured()) return null;

    const slug = await this.getTenantSlug(tenantId);
    if (!this.isAllowedForTenantSlug(slug)) return null;

    const { data: rows } = await this.db
      .from('whatsapp_instances')
      .select('*')
      .eq('tenant_id', tenantId)
      .eq('integration_type', 'datacrazy')
      .eq('is_active', true);

    if (!rows?.length) return null;

    let last: unknown = null;
    for (const existing of rows) {
      const dcId =
        (existing.settings as Record<string, unknown> | null)?.datacrazy_instance_id ||
        config.whatsapp.datacrazy.instanceId;
      if (typeof dcId !== 'string' || !dcId) continue;

      let dcInstance: DatacrazyInstance | null = null;
      try {
        dcInstance = await datacrazyApi.getInstance(dcId);
      } catch {
        dcInstance = null;
      }

      const status =
        dcInstance?.status === 'CONNECTED' || dcInstance?.isActive
          ? 'connected'
          : dcInstance
            ? 'disconnected'
            : existing.status || 'disconnected';

      const { data, error } = await this.db
        .from('whatsapp_instances')
        .update({
          status,
          last_connected_at:
            status === 'connected'
              ? new Date().toISOString()
              : existing.last_connected_at || null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', existing.id)
        .select()
        .single();
      if (!error) last = data;
    }

    return last;
  }

  async listRemoteInstances(search?: string) {
    return datacrazyApi.listInstances(search ? { search } : undefined);
  }

  async linkInstance(
    tenantId: string,
    input: { datacrazyInstanceId: string; name?: string; phoneNumber?: string }
  ) {
    const slug = await this.getTenantSlug(tenantId);
    if (!this.isAllowedForTenantSlug(slug)) {
      throw new Error('Datacrazy não está disponível neste workspace');
    }
    if (!datacrazyApi.isConfigured()) {
      throw new Error('DATACRAZY_API_KEY não configurada');
    }

    const dcId = input.datacrazyInstanceId.trim();
    if (!dcId) throw new Error('datacrazy_instance_id é obrigatório');

    let dcInstance: DatacrazyInstance | null = null;
    try {
      dcInstance = await datacrazyApi.getInstance(dcId);
    } catch {
      const all = await datacrazyApi.listInstances();
      dcInstance = all.find((i) => i.id === dcId) || null;
    }
    if (!dcInstance) throw new Error('Instância Datacrazy não encontrada');

    const cfg = config.whatsapp.datacrazy;
    const instanceName = `datacrazy-${dcId}`;
    const status =
      dcInstance.status === 'CONNECTED' || dcInstance.isActive ? 'connected' : 'disconnected';

    const cfgPhone =
      typeof dcInstance.config?.phoneNumber === 'string'
        ? String(dcInstance.config.phoneNumber).replace(/\D/g, '')
        : '';
    const phoneNumber = input.phoneNumber || cfgPhone || cfg.phoneNumber || null;

    const { data: existingRows } = await this.db
      .from('whatsapp_instances')
      .select('id, settings, instance_name')
      .eq('tenant_id', tenantId)
      .eq('integration_type', 'datacrazy');

    const existing =
      existingRows?.find(
        (row) =>
          row.instance_name === instanceName ||
          (row.settings as Record<string, unknown> | null)?.datacrazy_instance_id === dcId
      ) || null;

    // Compat: reutiliza a row legada só se for a mesma conexão Datacrazy (ou ainda sem ID)
    const legacyName = cfg.instanceName || 'datacrazy-atendimento';
    let legacy: { id: string; settings: unknown; instance_name: string } | null = null;
    if (!existing && existingRows?.length) {
      legacy =
        existingRows.find((row) => {
          if (row.instance_name !== legacyName) return false;
          const sid = (row.settings as Record<string, unknown> | null)?.datacrazy_instance_id;
          return !sid || sid === dcId || (cfg.instanceId && sid === cfg.instanceId);
        }) || null;
    }

    const targetId = existing?.id || legacy?.id || null;

    const payload = {
      name: input.name?.trim() || dcInstance.name || cfg.displayName || 'Atendimento Datacrazy',
      instance_name: instanceName,
      status,
      phone_number: phoneNumber,
      admin_only: cfg.adminOnly,
      integration_type: 'datacrazy',
      settings: {
        provider: 'datacrazy',
        integration_type: 'datacrazy',
        admin_only: cfg.adminOnly,
        datacrazy_instance_id: dcId,
        display_phone: phoneNumber,
        meta_phone_number_id:
          (typeof dcInstance.config?.phoneNumberId === 'string'
            ? dcInstance.config.phoneNumberId
            : null) ||
          cfg.metaPhoneNumberId ||
          null,
        waba_id:
          (typeof dcInstance.config?.wabaId === 'string' ? dcInstance.config.wabaId : null) ||
          cfg.wabaId ||
          null,
      },
      qr_code: null,
      last_connected_at: status === 'connected' ? new Date().toISOString() : null,
      is_active: true,
    };

    if (targetId) {
      const { data, error } = await this.db
        .from('whatsapp_instances')
        .update({ ...payload, updated_at: new Date().toISOString() })
        .eq('id', targetId)
        .select()
        .single();
      if (error) throw new Error(error.message);
      return data;
    }

    const { data, error } = await this.db
      .from('whatsapp_instances')
      .insert({ tenant_id: tenantId, ...payload })
      .select()
      .single();
    if (error) throw new Error(error.message);
    return data;
  }

  private getDatacrazyInstanceId(instance: {
    settings?: Record<string, unknown> | null;
  }): string | null {
    const id = instance.settings?.datacrazy_instance_id;
    return typeof id === 'string' && id ? id : config.whatsapp.datacrazy.instanceId || null;
  }

  /**
   * Força import de mensagens de uma conversa (ex.: ao abrir o chat).
   * Recupera envios feitos na Datacrazy / fora do CRM.
   */
  async syncSingleConversation(tenantId: string, instanceId: string, conversationId: string) {
    const { data: instance } = await this.db
      .from('whatsapp_instances')
      .select('*')
      .eq('id', instanceId)
      .eq('tenant_id', tenantId)
      .single();
    if (!instance || getIntegrationType(instance) !== 'datacrazy') {
      return { messages: 0 };
    }

    const { data: conv } = await this.db
      .from('conversations')
      .select('id, remote_jid')
      .eq('id', conversationId)
      .eq('tenant_id', tenantId)
      .eq('instance_id', instanceId)
      .maybeSingle();
    if (!conv) return { messages: 0 };

    const dcConversationId = parseDatacrazyConversationId(conv.remote_jid as string);
    if (!dcConversationId) return { messages: 0 };

    const dcInstanceId = this.getDatacrazyInstanceId(instance);
    if (!dcInstanceId) return { messages: 0 };

    let remote: DatacrazyConversation | null = null;
    try {
      const list = await datacrazyApi.listConversations({
        instanceIds: [dcInstanceId],
        take: 50,
      });
      remote = list.find((c) => c.id === dcConversationId) || null;
    } catch {
      remote = null;
    }

    if (!remote) {
      remote = {
        id: dcConversationId,
        lastMessageDate: new Date().toISOString(),
      };
    }

    const result = await this.upsertConversationFromRemote(tenantId, instance, remote, {
      forceFetchMessages: true,
    });
    return { messages: result?.newMessages || 0 };
  }

  async syncConversations(tenantId: string, instanceId: string) {
    const now = Date.now();
    const cooldownUntil = this.syncCooldownUntil.get(instanceId) || 0;
    if (now < cooldownUntil) {
      return { conversations: 0, messages: 0, fetched: 0, skipped: true as const };
    }
    if (this.syncInFlight.has(instanceId)) {
      return { conversations: 0, messages: 0, fetched: 0, skipped: true as const };
    }
    this.syncInFlight.add(instanceId);

    try {
      return await this.syncConversationsInner(tenantId, instanceId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/too many requests|429/i.test(msg)) {
        // Backoff agressivo para não martelar a API
        this.syncCooldownUntil.set(instanceId, Date.now() + 60_000);
        console.warn('[Datacrazy] rate limit — sync pausado 60s:', instanceId);
        return { conversations: 0, messages: 0, fetched: 0, rate_limited: true as const };
      }
      throw err;
    } finally {
      this.syncInFlight.delete(instanceId);
    }
  }

  private async syncConversationsInner(tenantId: string, instanceId: string) {
    const { data: instance } = await this.db
      .from('whatsapp_instances')
      .select('*')
      .eq('id', instanceId)
      .eq('tenant_id', tenantId)
      .single();

    if (!instance) throw new Error('Instância não encontrada');
    if (getIntegrationType(instance) !== 'datacrazy') {
      throw new Error('Instância não é Datacrazy');
    }

    const dcInstanceId = this.getDatacrazyInstanceId(instance);
    if (!dcInstanceId) throw new Error('datacrazy_instance_id não configurado nesta conexão');

    // Correção única: isPending do Datacrazy foi mapeado para fila "Atendimento".
    // Novas conversas vão para "Conversas"; pending só via handoff do fluxo Nexus.
    const settings =
      instance.settings && typeof instance.settings === 'object'
        ? { ...(instance.settings as Record<string, unknown>) }
        : {};
    if (!settings.pending_status_repaired) {
      await this.db
        .from('conversations')
        .update({ status: 'open', updated_at: new Date().toISOString() })
        .eq('tenant_id', tenantId)
        .eq('instance_id', instanceId)
        .eq('status', 'pending');
      await this.db
        .from('whatsapp_instances')
        .update({
          settings: { ...settings, pending_status_repaired: true },
          updated_at: new Date().toISOString(),
        })
        .eq('id', instanceId);
    }

    const remoteConversations = await datacrazyApi.listConversations({
      instanceIds: [dcInstanceId],
      take: 40,
    });

    let syncedConversations = 0;
    let syncedMessages = 0;

    // Sequencial (evita rajada de listMessages → 429)
    for (const remote of remoteConversations) {
      if (!remote?.id) continue;
      const result = await this.upsertConversationFromRemote(tenantId, instance, remote);
      if (result) {
        syncedConversations += 1;
        syncedMessages += result.newMessages;
      }
    }

    // Próximo sync no mínimo em 12s
    this.syncCooldownUntil.set(instanceId, Date.now() + 12_000);

    return {
      conversations: syncedConversations,
      messages: syncedMessages,
      fetched: remoteConversations.length,
    };
  }

  private async upsertConversationFromRemote(
    tenantId: string,
    instance: {
      id: string;
      instance_name?: string;
      settings?: Record<string, unknown> | null;
    },
    remote: DatacrazyConversation,
    options?: { forceFetchMessages?: boolean }
  ): Promise<{ conversationId: string; newMessages: number } | null> {
    const remoteJid = buildDatacrazyRemoteJid(remote.id);
    const phone = normalizePhone(remote.contact?.contactId || remote.contact?.id);
    const contactName = remote.name || remote.contact?.name || phone || 'Contato';
    const lastAt =
      remote.lastMessageDate ||
      remote.lastReceivedMessageDate ||
      remote.lastSendedMessageDate ||
      new Date().toISOString();

    const { data: existing } = await this.db
      .from('conversations')
      .select('id, is_archived, unread_count, last_message_at, last_message_preview')
      .eq('tenant_id', tenantId)
      .eq('instance_id', instance.id)
      .eq('remote_jid', remoteJid)
      .maybeSingle();

    let conversationId = existing?.id as string | undefined;

    if (conversationId) {
      await this.db
        .from('conversations')
        .update({
          contact_name: contactName,
          contact_phone: phone || null,
          contact_picture_url: remote.imageURL || remote.contact?.imageURL || null,
          // Não sobrescreve last_message_at aqui — só após importar mensagens.
          // Mensagens Meta/CRM locais podem estar à frente do lastAt Datacrazy.
          updated_at: new Date().toISOString(),
          is_group: Boolean(remote.isGroup),
          ...(remote.finished ? { status: 'closed' } : {}),
        })
        .eq('id', conversationId);

      // Só pula o GET /messages quando o inbound da Datacrazy já está no CRM.
      // Comparar lastMessageDate com a última mensagem QUALQUER (incluindo o
      // outbound que acabamos de gravar) descarta a resposta do cliente 1–2s
      // depois — lastMessageDate cai na janela de 1,5s e o inbound nunca entra.
      if (!options?.forceFetchMessages) {
        const lastReceivedAt = remote.lastReceivedMessageDate
          ? new Date(remote.lastReceivedMessageDate).getTime()
          : 0;
        if (lastReceivedAt) {
          const { data: lastInbound } = await this.db
            .from('messages')
            .select('created_at')
            .eq('conversation_id', conversationId)
            .eq('instance_id', instance.id)
            .eq('direction', 'inbound')
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();
          const prevInboundAt = lastInbound?.created_at
            ? new Date(String(lastInbound.created_at)).getTime()
            : 0;
          if (prevInboundAt && lastReceivedAt <= prevInboundAt + 1500) {
            return { conversationId, newMessages: 0 };
          }
        }
      }
    } else {
      const { data: created, error } = await this.db
        .from('conversations')
        .insert({
          tenant_id: tenantId,
          instance_id: instance.id,
          remote_jid: remoteJid,
          contact_name: contactName,
          contact_phone: phone || null,
          contact_picture_url: remote.imageURL || remote.contact?.imageURL || null,
          // Sempre "Conversas" (open). "Atendimento" (pending) só via handoff do fluxo Nexus.
          status: remote.finished ? 'closed' : 'open',
          is_group: Boolean(remote.isGroup),
          is_archived: false,
          unread_count: 0,
          last_message_at: lastAt,
          last_message_preview: remote.lastMessagePreview || null,
        })
        .select('id')
        .single();
      if (error || !created) {
        console.warn('[Datacrazy] falha ao criar conversa:', error?.message);
        return null;
      }
      conversationId = created.id;
    }

    const messages = await datacrazyApi.listMessages(remote.id);
    // Ordenar do mais antigo ao mais novo
    const ordered = [...messages].sort((a, b) =>
      String(a.createdAt || '').localeCompare(String(b.createdAt || ''))
    );

    let newMessages = 0;
    let lastPreview = '';
    let lastInboundAt: string | null = null;
    const newInboundContents: string[] = [];

    for (const msg of ordered) {
      if (!msg?.id || msg.isInternal) continue;
      const inserted = await this.upsertMessage(tenantId, instance.id, conversationId!, msg);
      if (inserted) {
        newMessages += 1;
        lastPreview = previewFromMessage(msg);
        if (!isOutboundMessage(msg)) {
          if (msg.createdAt) lastInboundAt = msg.createdAt;
          const body = String(msg.body || '').trim();
          if (body) {
            newInboundContents.push(body);
          } else if (msg.attachments?.length) {
            // Vídeo/mídia sem legenda — necessário p/ fluxo de aprovação
            newInboundContents.push('[mídia]');
          }
        }
      }
    }

    if (newMessages > 0) {
      const bumpAt = new Date().toISOString();
      const inboundNew = newInboundContents.length;
      await this.db
        .from('conversations')
        .update({
          last_message_at: bumpAt,
          last_message_preview: lastPreview || null,
          updated_at: bumpAt,
          ...(lastInboundAt
            ? {
                last_inbound_at: lastInboundAt,
                // Cliente falou de novo → reabre (fluxo segue sem CRM aberto)
                status: 'open',
                closed_at: null,
                closed_by: null,
              }
            : {}),
          ...(existing?.is_archived || inboundNew === 0
            ? {}
            : {
                unread_count: (existing?.unread_count || 0) + inboundNew,
              }),
        })
        .eq('id', conversationId);

      emitWhatsAppMessage({
        tenantId,
        instanceId: instance.id,
        conversationId: conversationId!,
        direction: inboundNew > 0 ? 'inbound' : 'outbound',
        preview: lastPreview?.slice(0, 120),
      });

      // Assistente de consultas ou automação (boas-vindas)
      if (newInboundContents.length) {
        try {
          const { infoAssistantService } = await import('./info-assistant.service.js');
          const { automationExecutor } = await import('./automation-executor.service.js');
          for (const content of newInboundContents) {
            if (
              await infoAssistantService.shouldHandle(
                {
                  id: instance.id,
                  tenant_id: tenantId,
                  phone_number:
                    typeof instance.settings?.phone_number === 'string'
                      ? instance.settings.phone_number
                      : null,
                  instance_name: instance.instance_name,
                },
                conversationId!
              )
            ) {
              const handled = await infoAssistantService.handleInbound({
                tenantId,
                instanceId: instance.id,
                instanceName: instance.instance_name || 'datacrazy',
                conversationId: conversationId!,
                messageContent: content,
                instancePhone:
                  typeof instance.settings?.phone_number === 'string'
                    ? instance.settings.phone_number
                    : null,
              });
              if (handled) continue;
            }
            await automationExecutor.handleInboundMessage({
              tenantId,
              instanceId: instance.id,
              instanceName: instance.instance_name || 'datacrazy',
              conversationId: conversationId!,
              messageContent: content,
            });
          }
        } catch (err) {
          console.warn(
            '[Datacrazy] automação:',
            err instanceof Error ? err.message : err
          );
        }
      }
    }

    return { conversationId: conversationId!, newMessages };
  }

  private async upsertMessage(
    tenantId: string,
    instanceId: string,
    conversationId: string,
    msg: DatacrazyMessage
  ): Promise<boolean> {
    const { data: existing } = await this.db
      .from('messages')
      .select('id')
      .eq('instance_id', instanceId)
      .eq('external_id', msg.id)
      .maybeSingle();
    if (existing) return false;

    const mapped = mapAttachmentType(msg);
    const direction = isOutboundMessage(msg) ? 'outbound' : 'inbound';

    const { error } = await this.db.from('messages').insert({
      tenant_id: tenantId,
      conversation_id: conversationId,
      instance_id: instanceId,
      external_id: msg.id,
      direction,
      type: mapped.type,
      content: mapped.content,
      media_url: mapped.mediaUrl,
      media_mime_type: mapped.mediaMimeType,
      media_filename: mapped.mediaFilename,
      status: direction === 'outbound' ? 'sent' : 'delivered',
      metadata: { provider: 'datacrazy', raw: msg },
      created_at: msg.createdAt || new Date().toISOString(),
    });

    if (error) {
      if (/duplicate|unique|23505/i.test(error.message)) return false;
      console.warn('[Datacrazy] insert message:', error.message);
      return false;
    }
    return true;
  }

  async sendText(params: {
    tenantId: string;
    conversationId: string;
    instanceId: string;
    remoteJid: string;
    content: string;
    userId?: string | null;
  }) {
    const dcConversationId = parseDatacrazyConversationId(params.remoteJid);
    if (!dcConversationId) {
      throw new Error('Conversa Datacrazy inválida (remote_jid)');
    }

    let sent: DatacrazyMessage | null = null;
    let externalId: string | undefined;
    let sendVia: 'datacrazy' | 'meta' = 'datacrazy';

    try {
      sent = await datacrazyApi.sendMessage(dcConversationId, params.content);
      externalId = sent?.id || `dc-out-${Date.now()}`;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const rateLimited = /too many requests|429/i.test(msg);
      console.warn(
        `[Datacrazy] send falhou${rateLimited ? ' (rate limit)' : ''}:`,
        msg
      );

      // Fallback: Cloud API Meta (mesmo número) — não depende da cota Datacrazy
      const { data: instance } = await this.db
        .from('whatsapp_instances')
        .select('id, settings')
        .eq('id', params.instanceId)
        .maybeSingle();
      const { data: conv } = await this.db
        .from('conversations')
        .select('contact_phone')
        .eq('id', params.conversationId)
        .maybeSingle();

      let phone = normalizePhone(conv?.contact_phone);
      if (phone.length < 10) {
        phone = await this.resolvePhoneFromMessages(params.conversationId, params.instanceId);
      }
      if (phone.length < 10) {
        throw new Error(
          rateLimited
            ? 'Datacrazy sobrecarregada (muitas requisições). Aguarde ~1 min e tente de novo.'
            : msg
        );
      }

      const { resolveDatacrazyMetaCredentials } = await import('./datacrazy-meta-credentials.js');
      const { sendMetaTextMessage } = await import('../../infrastructure/meta/meta-cloud.service.js');
      const creds = await resolveDatacrazyMetaCredentials({
        settings: (instance?.settings as Record<string, unknown> | null) ?? null,
      });
      if (!creds?.phoneNumberId || !creds.accessToken) {
        throw new Error(
          rateLimited
            ? 'Datacrazy sobrecarregada e sem credenciais Meta para fallback. Aguarde 1 min.'
            : msg
        );
      }

      const meta = await sendMetaTextMessage(phone, params.content, {
        accessToken: creds.accessToken,
        phoneNumberId: creds.phoneNumberId,
      });
      externalId = meta.messageId || `meta-out-${Date.now()}`;
      sendVia = 'meta';

      // Preenche telefone na conversa para próximos envios
      if (!conv?.contact_phone) {
        await this.db
          .from('conversations')
          .update({ contact_phone: phone, updated_at: new Date().toISOString() })
          .eq('id', params.conversationId);
      }
    }

    const isUuid =
      typeof params.userId === 'string' &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        params.userId
      );

    const { data: message, error } = await this.db
      .from('messages')
      .insert({
        tenant_id: params.tenantId,
        conversation_id: params.conversationId,
        instance_id: params.instanceId,
        external_id: externalId,
        direction: 'outbound',
        type: 'text',
        content: params.content,
        ...(isUuid ? { sent_by: params.userId } : {}),
        status: 'sent',
        metadata: {
          provider: sendVia === 'meta' ? 'meta-cloud' : 'datacrazy',
          raw: sent,
          ...(sendVia === 'meta' ? { fallback: 'meta' } : {}),
          ...(isUuid ? {} : { automation: true }),
        },
      })
      .select()
      .single();

    if (error) throw new Error(error.message);

    const bumpAt = new Date().toISOString();
    await this.db
      .from('conversations')
      .update({
        last_message_at: bumpAt,
        last_message_preview: params.content.slice(0, 100),
        updated_at: bumpAt,
        status: 'open',
        ...(isUuid ? { assigned_to: params.userId } : {}),
      })
      .eq('id', params.conversationId);

    emitWhatsAppMessage({
      tenantId: params.tenantId,
      instanceId: params.instanceId,
      conversationId: params.conversationId,
      direction: 'outbound',
      messageId: message?.id,
      preview: params.content.slice(0, 120),
    });

    // Este número não recebe inbound pelo webhook da Meta (a Datacrazy segura
    // o webhook). Depois do envio, busca de novo a conversa para pegar a resposta.
    const refetch = (delayMs: number) => {
      setTimeout(() => {
        this.syncSingleConversation(
          params.tenantId,
          params.instanceId,
          params.conversationId
        ).catch((err) => {
          console.warn(
            '[Datacrazy] refetch pós-envio:',
            err instanceof Error ? err.message : err
          );
        });
      }, delayMs);
    };
    refetch(2500);
    refetch(8000);

    return message;
  }

  private async resolvePhoneFromMessages(
    conversationId: string,
    instanceId: string
  ): Promise<string> {
    const { data: rows } = await this.db
      .from('messages')
      .select('metadata')
      .eq('conversation_id', conversationId)
      .eq('instance_id', instanceId)
      .eq('direction', 'inbound')
      .order('created_at', { ascending: false })
      .limit(8);

    for (const row of rows || []) {
      const meta = (row.metadata || {}) as Record<string, unknown>;
      const raw = (meta.raw || meta) as Record<string, unknown>;
      const contact = (raw.contact || {}) as Record<string, unknown>;
      const phone = normalizePhone(
        (contact.contactId as string) || (contact.id as string) || ''
      );
      if (phone.length >= 10 && phone.length <= 15) return phone;
    }
    return '';
  }

  /** Sync em background — não depende de ninguém logado no CRM. */
  async pollAllLinkedInstances() {
    if (!datacrazyApi.isConfigured()) return;

    const { data: instances, error } = await this.db
      .from('whatsapp_instances')
      .select('id, tenant_id')
      .eq('integration_type', 'datacrazy')
      .eq('is_active', true);

    if (error) {
      console.warn('[Datacrazy] poll list:', error.message);
      return;
    }
    if (!instances?.length) return;

    for (const instance of instances) {
      try {
        await this.syncConversations(instance.tenant_id, instance.id);
      } catch (err) {
        console.warn(
          '[Datacrazy] poll',
          instance.id,
          err instanceof Error ? err.message : err
        );
      }
    }
  }
}

export const datacrazyWhatsappService = new DatacrazyWhatsappService();

export function startDatacrazyAutomationPoll() {
  const tick = () => {
    datacrazyWhatsappService.pollAllLinkedInstances().catch((err) => {
      console.warn('[Datacrazy] poll:', err instanceof Error ? err.message : err);
    });
  };
  setTimeout(tick, 8000);
  setInterval(tick, 12000);
}
