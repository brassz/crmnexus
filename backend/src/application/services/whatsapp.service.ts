import { getSupabaseAdmin } from '../../infrastructure/database/supabase.js';
import { evolutionApi } from '../../infrastructure/evolution/evolution-api.service.js';

interface MessageKey {
  id: string;
  fromMe: boolean;
  remoteJid: string;
  remoteJidAlt?: string;
  participant?: string;
}

interface EvolutionMessageData {
  key: MessageKey;
  message?: Record<string, unknown>;
  pushName?: string;
  messageTimestamp?: number;
}

interface EvolutionChat {
  remoteJid: string;
  pushName?: string;
  name?: string;
  profilePicUrl?: string;
  updatedAt?: string;
  unreadCount?: number;
  lastMessage?: EvolutionMessageData & { message?: Record<string, unknown> };
}

interface EvolutionContact {
  id?: string | { user?: string };
  remoteJid?: string;
  pushName?: string;
  name?: string;
}

const OWN_NAME_PATTERN = /^(você|voce|you)$/i;

export function resolveJid(key: MessageKey): string {
  return key.remoteJidAlt || key.remoteJid;
}

export function resolvePhone(jid: string): string {
  return jid.split('@')[0].replace(/\D/g, '');
}

/** Evolution API accepts full JIDs (@lid, @g.us, @s.whatsapp.net); bare LID numbers fail. */
export function resolveSendRecipient(remoteJid: string): string {
  if (remoteJid.includes('@')) return remoteJid;
  return remoteJid.split('@')[0];
}

export function resolveChatJid(chat: EvolutionChat): string {
  const alt = chat.lastMessage?.key?.remoteJidAlt;
  const primary = chat.remoteJid;
  if (primary?.endsWith('@lid') && alt && !alt.endsWith('@lid')) return alt;
  if (alt && !alt.endsWith('@lid')) return alt;
  return primary || alt || '';
}

function contactJid(contact: EvolutionContact): string | undefined {
  if (typeof contact.id === 'string') return contact.id;
  if (contact.id?.user) return contact.id.user;
  return contact.remoteJid;
}

export function buildContactsNameMap(contacts: EvolutionContact[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const contact of contacts) {
    const jid = contactJid(contact);
    const name = contact.pushName || contact.name;
    if (jid && name?.trim()) map.set(jid, name.trim());
  }
  return map;
}

function isUsablePushName(name?: string, fromMe?: boolean): boolean {
  if (!name?.trim()) return false;
  if (fromMe) return false;
  if (OWN_NAME_PATTERN.test(name.trim())) return false;
  return true;
}

function profileLookupCandidates(jid: string, altJid?: string): string[] {
  const candidates: string[] = [];
  const add = (value?: string) => {
    if (!value || candidates.includes(value)) return;
    candidates.push(value);
  };

  if (altJid && !altJid.endsWith('@lid')) {
    add(resolveSendRecipient(altJid));
    add(resolvePhone(altJid));
  }

  const recipient = resolveSendRecipient(jid);
  if (!recipient.endsWith('@lid')) {
    add(recipient);
    add(resolvePhone(jid));
  }

  add(recipient);

  return candidates.filter(Boolean);
}

export async function resolveContactInfo(
  instanceName: string,
  jid: string,
  hints?: {
    pushName?: string;
    fromMe?: boolean;
    profilePicUrl?: string;
    altJid?: string;
    contactsCache?: Map<string, string>;
  }
): Promise<{ name: string; phone: string; picture?: string }> {
  const phone = resolvePhone(jid);
  const isGroup = jid.endsWith('@g.us');
  let name: string | undefined;
  let picture = hints?.profilePicUrl;

  const lookupKeys = [jid, hints?.altJid, resolveSendRecipient(jid)].filter(Boolean) as string[];
  if (hints?.contactsCache) {
    for (const key of lookupKeys) {
      const cached = hints.contactsCache.get(key);
      if (cached) {
        name = cached;
        break;
      }
    }
  }

  const hintName = isUsablePushName(hints?.pushName, hints?.fromMe) ? hints!.pushName!.trim() : undefined;
  if (!name && hintName) name = hintName;

  try {
    if (isGroup) {
      const group = await evolutionApi.findGroupInfo(instanceName, jid);
      if (group.subject?.trim()) name = group.subject.trim();
      if (group.pictureUrl) picture = group.pictureUrl;
    } else {
      for (const number of profileLookupCandidates(jid, hints?.altJid)) {
        try {
          const profile = await evolutionApi.fetchProfile(instanceName, number);
          if (profile.name?.trim()) {
            name = profile.name.trim();
            break;
          }
          if (profile.picture) picture = profile.picture;
        } catch {
          // tenta próximo identificador (@lid pode falhar; usa alt JID)
        }
      }
    }
  } catch (err) {
    console.warn('[WhatsApp] resolveContactInfo:', err instanceof Error ? err.message : err);
  }

  if (!name && hintName) name = hintName;
  if (!name?.trim()) name = phone;

  return { name: name.trim(), phone, picture };
}

export function extractMessageContent(message?: Record<string, unknown>): { content: string; type: string } {
  if (!message) return { content: '', type: 'text' };

  const content =
    (message.conversation as string) ||
    ((message.extendedTextMessage as Record<string, unknown>)?.text as string) ||
    ((message.imageMessage as Record<string, unknown>)?.caption as string) ||
    '';

  const type = message.imageMessage
    ? 'image'
    : message.videoMessage
      ? 'video'
      : message.audioMessage
        ? 'audio'
        : message.documentMessage
          ? 'document'
          : message.stickerMessage
            ? 'sticker'
            : 'text';

  return { content: content || (type !== 'text' ? `[${type}]` : ''), type };
}

export async function upsertConversationFromMessage(
  instance: { id: string; tenant_id: string; instance_name: string },
  msg: EvolutionMessageData,
  contactsCache?: Map<string, string>,
  options?: { skipRemoteLookup?: boolean }
): Promise<{
  conversationId: string;
  content: string;
  isInbound: boolean;
  isNewMessage: boolean;
} | null> {
  const db = getSupabaseAdmin();
  const key = msg.key;
  if (!key?.remoteJid) return null;

  const jid = resolveJid(key);
  const isGroup = jid.endsWith('@g.us');
  const altJid = key.remoteJidAlt || (key.remoteJid !== jid ? key.remoteJid : undefined);

  const skipRemoteLookup = options?.skipRemoteLookup === true;
  const phone = resolvePhone(jid);
  const hintName = isUsablePushName(msg.pushName, key.fromMe) ? msg.pushName!.trim() : undefined;
  const contact: { name: string; phone: string; picture?: string } = skipRemoteLookup
    ? { name: hintName || phone, phone }
    : await resolveContactInfo(instance.instance_name, jid, {
      pushName: msg.pushName,
      fromMe: key.fromMe,
      altJid,
      contactsCache,
    });

  let conversationId: string;

  const { data: existingConv } = await db
    .from('conversations')
    .select('id, contact_name')
    .eq('instance_id', instance.id)
    .eq('remote_jid', jid)
    .maybeSingle();

  if (existingConv) {
    conversationId = existingConv.id;
  } else {
    const { data: newConv, error } = await db
      .from('conversations')
      .insert({
        tenant_id: instance.tenant_id,
        instance_id: instance.id,
        remote_jid: jid,
        contact_name: contact.name,
        contact_phone: contact.phone,
        is_group: isGroup,
        status: 'open',
        contact_picture_url: contact.picture,
      })
      .select('id')
      .single();

    if (error || !newConv) return null;
    conversationId = newConv.id;
  }

  const conversationPatch: Record<string, unknown> = {
    contact_phone: contact.phone,
    updated_at: new Date().toISOString(),
  };
  const hasRealName = contact.name && contact.name !== contact.phone;
  if (hasRealName || !existingConv?.contact_name) {
    conversationPatch.contact_name = contact.name;
  }
  if (contact.picture) {
    conversationPatch.contact_picture_url = contact.picture;
  }
  await db.from('conversations').update(conversationPatch).eq('id', conversationId);

  const { content, type } = extractMessageContent(msg.message);
  const externalId = key.id;
  const isInbound = !key.fromMe;
  let isNewMessage = false;

  const { data: existingMsg } = await db
    .from('messages')
    .select('id')
    .eq('external_id', externalId)
    .eq('conversation_id', conversationId)
    .maybeSingle();

  if (!existingMsg && (content || type !== 'text')) {
    await db.from('messages').insert({
      tenant_id: instance.tenant_id,
      conversation_id: conversationId,
      instance_id: instance.id,
      external_id: externalId,
      direction: key.fromMe ? 'outbound' : 'inbound',
      type,
      content,
      metadata: msg,
      created_at: msg.messageTimestamp
        ? new Date(msg.messageTimestamp * 1000).toISOString()
        : new Date().toISOString(),
    });
    isNewMessage = true;
  }

  return { conversationId, content, isInbound, isNewMessage };
}

export class WhatsAppService {
  private db = getSupabaseAdmin();

  async syncChats(tenantId: string, instanceId: string) {
    const { data: instance } = await this.db
      .from('whatsapp_instances')
      .select('*')
      .eq('tenant_id', tenantId)
      .eq('id', instanceId)
      .single();

    if (!instance) throw new Error('Instância não encontrada');

    const [chats, contacts] = await Promise.all([
      evolutionApi.findChats(instance.instance_name) as Promise<EvolutionChat[]>,
      evolutionApi.findContacts(instance.instance_name) as Promise<EvolutionContact[]>,
    ]);
    const contactsCache = buildContactsNameMap(contacts);
    let synced = 0;

    for (const chat of chats) {
      const jid = resolveChatJid(chat);
      if (!jid) continue;

      const isGroup = jid.endsWith('@g.us');
      const altJid = chat.lastMessage?.key?.remoteJidAlt;
      const contact = await resolveContactInfo(instance.instance_name, jid, {
        pushName: chat.pushName || chat.name || chat.lastMessage?.pushName,
        fromMe: chat.lastMessage?.key?.fromMe,
        profilePicUrl: chat.profilePicUrl,
        altJid,
        contactsCache,
      });

      const { data: existing } = await this.db
        .from('conversations')
        .select('id')
        .eq('instance_id', instance.id)
        .eq('remote_jid', jid)
        .maybeSingle();

      const lastMsg = chat.lastMessage;
      const preview = lastMsg ? extractMessageContent(lastMsg.message).content : null;
      const lastAt = chat.updatedAt || (lastMsg?.messageTimestamp
        ? new Date(lastMsg.messageTimestamp * 1000).toISOString()
        : null);

      const convData = {
        contact_name: contact.name,
        contact_phone: contact.phone,
        contact_picture_url: contact.picture || chat.profilePicUrl,
        last_message_preview: preview?.slice(0, 100),
        last_message_at: lastAt,
        unread_count: chat.unreadCount || 0,
        is_group: isGroup,
      };

      if (existing) {
        await this.db.from('conversations').update(convData).eq('id', existing.id);
      } else {
        await this.db.from('conversations').insert({
          tenant_id: tenantId,
          instance_id: instance.id,
          remote_jid: jid,
          ...convData,
          status: 'open',
        });
      }

      if (lastMsg?.key) {
        await upsertConversationFromMessage(instance, lastMsg, contactsCache);
      }

      synced++;
    }

    return { synced, total: chats.length };
  }

  async syncAllInstances(tenantId: string) {
    const { data: instances } = await this.db
      .from('whatsapp_instances')
      .select('id, status')
      .eq('tenant_id', tenantId)
      .eq('status', 'connected');

    let total = 0;
    for (const inst of instances || []) {
      const result = await this.syncChats(tenantId, inst.id);
      total += result.synced;
    }
    return { synced: total };
  }

  async syncLinkedEvolutionInstances() {
    let remote: Array<{ instanceName: string; status: string; phone?: string; profileName?: string }>;
    try {
      remote = await evolutionApi.fetchInstances();
    } catch (err) {
      console.warn('[WhatsApp] fetchInstances:', err instanceof Error ? err.message : err);
      return { imported: 0, updated: 0 };
    }

    const { data: tenants } = await this.db.from('tenants').select('id').eq('is_active', true);
    if (!tenants?.length) return { imported: 0, updated: 0 };

    const { data: existing } = await this.db.from('whatsapp_instances').select('id, instance_name, status, tenant_id');
    const byName = new Map((existing || []).map((row) => [row.instance_name as string, row]));

    let imported = 0;
    let updated = 0;

    for (const item of remote) {
      const current = byName.get(item.instanceName);
      const status = item.status === 'connected' ? 'connected' : item.status === 'connecting' ? 'connecting' : 'disconnected';

      if (current) {
        const patch: Record<string, unknown> = {};
        if (current.status !== status) patch.status = status;
        if (item.phone) patch.phone_number = item.phone;
        if (item.profileName) patch.profile_name = item.profileName;
        if (status === 'connected') patch.last_connected_at = new Date().toISOString();
        if (Object.keys(patch).length) {
          await this.db.from('whatsapp_instances').update(patch).eq('id', current.id);
          updated++;
        }
        continue;
      }

      const tenantId =
        tenants.find((t) => item.instanceName.startsWith(String(t.id).slice(0, 8)))?.id ||
        tenants[0].id;

      const { error } = await this.db.from('whatsapp_instances').insert({
        tenant_id: tenantId,
        name: item.profileName || item.instanceName,
        instance_name: item.instanceName,
        phone_number: item.phone || null,
        profile_name: item.profileName || null,
        status,
        last_connected_at: status === 'connected' ? new Date().toISOString() : null,
        settings: { source: 'evolution-sync', provider: 'datacrazy' },
      });
      if (error) {
        console.warn('[WhatsApp] import instance', item.instanceName, error.message);
        continue;
      }
      imported++;
      console.log(`[WhatsApp] instância DataCrazy/Evolution vinculada: ${item.instanceName}`);
    }

    return { imported, updated };
  }

  async convertToCrm(
    tenantId: string,
    userId: string,
    conversationId: string,
    input: { stage_id: string; title?: string; value?: number }
  ) {
    const { data: conversation } = await this.db
      .from('conversations')
      .select('id, contact_name, contact_phone, client_id, is_group')
      .eq('tenant_id', tenantId)
      .eq('id', conversationId)
      .single();

    if (!conversation) throw new Error('Conversa não encontrada');
    if (conversation.is_group) throw new Error('Não é possível criar lead para grupos');

    const { data: stage } = await this.db
      .from('pipeline_stages')
      .select('id, pipeline_id, name')
      .eq('id', input.stage_id)
      .single();

    if (!stage) throw new Error('Estágio não encontrado');

    const { data: pipeline } = await this.db
      .from('pipelines')
      .select('tenant_id')
      .eq('id', stage.pipeline_id)
      .eq('tenant_id', tenantId)
      .single();

    if (!pipeline) throw new Error('Estágio não encontrado');

    let clientId = conversation.client_id as string | null;

    if (!clientId) {
      const phone = conversation.contact_phone;
      if (phone) {
        const { data: existing } = await this.db
          .from('clients')
          .select('id')
          .eq('tenant_id', tenantId)
          .or(`whatsapp.eq.${phone},phone.eq.${phone}`)
          .maybeSingle();

        if (existing) clientId = existing.id;
      }

      if (!clientId) {
        const { data: client, error } = await this.db
          .from('clients')
          .insert({
            tenant_id: tenantId,
            name: conversation.contact_name || conversation.contact_phone || 'Contato WhatsApp',
            whatsapp: conversation.contact_phone,
            phone: conversation.contact_phone,
            origin: 'whatsapp',
            assigned_to: userId,
          })
          .select()
          .single();

        if (error || !client) throw new Error(error?.message || 'Erro ao criar cliente');
        clientId = client.id;
      }

      await this.db
        .from('conversations')
        .update({ client_id: clientId })
        .eq('id', conversationId);
    }

    const { data: lead, error: leadError } = await this.db
      .from('leads')
      .insert({
        tenant_id: tenantId,
        client_id: clientId,
        pipeline_id: stage.pipeline_id,
        stage_id: input.stage_id,
        title: input.title || conversation.contact_name || `Lead - ${conversation.contact_phone}`,
        value: input.value || 0,
        source: 'whatsapp',
        assigned_to: userId,
      })
      .select('*, pipeline_stages(name, stage, color)')
      .single();

    if (leadError || !lead) throw new Error(leadError?.message || 'Erro ao criar lead');

    return { client_id: clientId, lead };
  }
}
