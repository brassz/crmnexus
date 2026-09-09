import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { getSupabaseAdmin } from '../../infrastructure/database/supabase.js';
import { resolveMessageMedia } from './message-media.service.js';
import { isNexusAtendimentoInstance } from '../../shared/constants/nexus-atendimento.js';
import type { UserRole } from '../../shared/types/index.js';

export const DOCUMENT_SOURCE_NEXUS_OFICIAL = 'nexus_oficial';
export const DOCUMENT_SOURCE_OUTROS = 'whatsapp';

export interface ClientDocumentRow {
  id: string;
  client_id: string;
  tenant_id: string;
  name: string;
  file_url: string;
  file_type: string | null;
  file_size: number | null;
  uploaded_by: string | null;
  created_at: string;
  source?: string | null;
  message_id?: string | null;
  conversation_id?: string | null;
  clients?: { id: string; name: string; phone?: string; whatsapp?: string } | null;
  uploader?: { id: string; name: string; email?: string } | null;
}

export function canViewAllDocuments(role: UserRole): boolean {
  return role === 'admin' || role === 'manager';
}

type AccessCtx = {
  userId: string;
  role: UserRole;
};

function sanitizeFileBase(name: string): string {
  const cleaned = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\w\s.-]/g, '')
    .trim()
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 80);
  return cleaned || 'Cliente';
}

function extensionFrom(fileName: string, mimetype: string): string {
  const fromName = path.extname(fileName || '').toLowerCase();
  if (fromName && fromName.length <= 8) return fromName;
  if (mimetype.includes('pdf')) return '.pdf';
  if (mimetype.includes('png')) return '.png';
  if (mimetype.includes('jpeg') || mimetype.includes('jpg')) return '.jpg';
  if (mimetype.includes('mp4') || mimetype.includes('video')) return '.mp4';
  if (mimetype.includes('word') || mimetype.includes('msword')) return '.doc';
  if (mimetype.includes('sheet') || mimetype.includes('excel')) return '.xls';
  return '';
}

function extractMessageIdFromFileUrl(fileUrl: string): string | null {
  const base = fileUrl.split('/').pop() || '';
  const match = base.match(
    /(?:^pj_)?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})_/i
  );
  return match ? match[1] : null;
}

function isPjArchivedFile(fileUrl: string | null | undefined): boolean {
  return /(?:^|\/)pj_[0-9a-f]{8}-/i.test(String(fileUrl || ''));
}

function documentsDir(tenantId: string, clientId: string) {
  return path.join(process.cwd(), 'uploads', 'documents', tenantId, clientId);
}

function publicFileUrl(tenantId: string, clientId: string, storedName: string) {
  return `/api/uploads/documents/${tenantId}/${clientId}/${storedName}`;
}

function diskPathFromUrl(fileUrl: string): string | null {
  const marker = '/api/uploads/';
  const idx = fileUrl.indexOf(marker);
  if (idx < 0) return null;
  const relative = fileUrl.slice(idx + marker.length);
  return path.join(process.cwd(), 'uploads', relative);
}

export class ClientDocumentService {
  private db = getSupabaseAdmin();

  private assertCanAccess(doc: ClientDocumentRow, access: AccessCtx) {
    if (canViewAllDocuments(access.role)) return;
    if (doc.uploaded_by !== access.userId) {
      throw new Error('Sem permissão para acessar este documento');
    }
  }

  private async classifyDocumentSources(
    tenantId: string,
    rows: ClientDocumentRow[]
  ): Promise<ClientDocumentRow[]> {
    if (!rows.length) return rows;

    const convIds = new Set<string>();
    const msgIds = new Set<string>();
    const rowMessageId = new Map<string, string>();

    for (const row of rows) {
      if (row.source === DOCUMENT_SOURCE_NEXUS_OFICIAL) continue;
      if (row.conversation_id) convIds.add(row.conversation_id);
      const messageId = row.message_id || extractMessageIdFromFileUrl(row.file_url);
      if (messageId) {
        msgIds.add(messageId);
        rowMessageId.set(row.id, messageId);
      }
    }

    const msgToConv = new Map<string, string>();
    if (msgIds.size) {
      const { data: messages } = await this.db
        .from('messages')
        .select('id, conversation_id, instance_id')
        .eq('tenant_id', tenantId)
        .in('id', [...msgIds]);
      for (const message of messages || []) {
        if (message.conversation_id) {
          convIds.add(message.conversation_id as string);
          msgToConv.set(message.id as string, message.conversation_id as string);
        }
      }
    }

    const convToOficial = new Map<string, boolean>();
    const instanceIds = new Set<string>();
    if (convIds.size) {
      const { data: conversations } = await this.db
        .from('conversations')
        .select('id, instance_id, whatsapp_instances(name, instance_name, phone_number)')
        .in('id', [...convIds]);
      for (const conversation of conversations || []) {
        if (conversation.instance_id) instanceIds.add(conversation.instance_id as string);
        const raw = conversation.whatsapp_instances as
          | { name?: string | null; instance_name?: string | null; phone_number?: string | null }
          | { name?: string | null; instance_name?: string | null; phone_number?: string | null }[]
          | null;
        const instance = Array.isArray(raw) ? raw[0] : raw;
        convToOficial.set(
          conversation.id as string,
          isNexusAtendimentoInstance(instance)
        );
      }

      const unresolved = [...convIds].filter((id) => !convToOficial.get(id));
      if (unresolved.length && instanceIds.size) {
        const { data: instances } = await this.db
          .from('whatsapp_instances')
          .select('id, name, instance_name, phone_number')
          .in('id', [...instanceIds]);
        const instanceOficial = new Map(
          (instances || []).map((row) => [row.id as string, isNexusAtendimentoInstance(row)])
        );
        for (const conversation of conversations || []) {
          if (convToOficial.get(conversation.id as string)) continue;
          const flag = instanceOficial.get(conversation.instance_id as string);
          if (flag) convToOficial.set(conversation.id as string, true);
        }
      }
    }

    const persistOficialIds: string[] = [];
    const classified = rows.map((row) => {
      if (row.source === DOCUMENT_SOURCE_NEXUS_OFICIAL || isPjArchivedFile(row.file_url)) {
        if (row.source !== DOCUMENT_SOURCE_NEXUS_OFICIAL) persistOficialIds.push(row.id);
        return { ...row, source: DOCUMENT_SOURCE_NEXUS_OFICIAL };
      }
      const messageId = rowMessageId.get(row.id);
      const conversationId =
        row.conversation_id || (messageId ? msgToConv.get(messageId) : undefined);
      const isOficial = Boolean(conversationId && convToOficial.get(conversationId));
      if (isOficial) persistOficialIds.push(row.id);
      return {
        ...row,
        source: isOficial ? DOCUMENT_SOURCE_NEXUS_OFICIAL : DOCUMENT_SOURCE_OUTROS,
        conversation_id: conversationId || row.conversation_id,
        message_id: messageId || row.message_id,
      };
    });

    if (persistOficialIds.length) {
      try {
        await this.db
          .from('client_documents')
          .update({ source: DOCUMENT_SOURCE_NEXUS_OFICIAL })
          .eq('tenant_id', tenantId)
          .in('id', persistOficialIds);
      } catch {
        /* classificação em memória já cobre a listagem */
      }
    }

    return classified;
  }

  async list(
    tenantId: string,
    access: AccessCtx,
    params?: { search?: string; clientId?: string; source?: string }
  ): Promise<ClientDocumentRow[]> {
    let query = this.db
      .from('client_documents')
      .select(
        '*, clients(id, name, phone, whatsapp), uploader:users!client_documents_uploaded_by_fkey(id, name, email)'
      )
      .eq('tenant_id', tenantId)
      .order('created_at', { ascending: false })
      .limit(1000);

    if (params?.clientId) {
      query = query.eq('client_id', params.clientId);
    }

    // Atendente / financeiro / marketing: só documentos que arquivou
    if (!canViewAllDocuments(access.role)) {
      query = query.eq('uploaded_by', access.userId);
    }

    const { data, error } = await query;
    if (error) {
      if (/uploader|users|foreign key|relationship/i.test(error.message)) {
        const fallback = await this.listWithoutUploader(tenantId, access, params);
        const classified = await this.classifyDocumentSources(tenantId, fallback);
        return this.filterBySource(classified, params?.source);
      }
      throw new Error(error.message);
    }

    let rows = (data || []) as ClientDocumentRow[];
    const search = params?.search?.trim().toLowerCase();
    if (search) {
      rows = rows.filter((row) => {
        const clientName = row.clients?.name?.toLowerCase() || '';
        const docName = row.name?.toLowerCase() || '';
        const uploaderName = row.uploader?.name?.toLowerCase() || '';
        return (
          clientName.includes(search) ||
          docName.includes(search) ||
          uploaderName.includes(search)
        );
      });
    }

    rows = await this.classifyDocumentSources(tenantId, rows);
    return this.filterBySource(rows, params?.source);
  }

  private filterBySource(rows: ClientDocumentRow[], source?: string) {
    if (source === DOCUMENT_SOURCE_NEXUS_OFICIAL) {
      return rows.filter((row) => row.source === DOCUMENT_SOURCE_NEXUS_OFICIAL);
    }
    if (source === 'outros' || source === DOCUMENT_SOURCE_OUTROS) {
      return rows.filter((row) => row.source !== DOCUMENT_SOURCE_NEXUS_OFICIAL);
    }
    return rows;
  }

  private async listWithoutUploader(
    tenantId: string,
    access: AccessCtx,
    params?: { search?: string; clientId?: string }
  ): Promise<ClientDocumentRow[]> {
    let query = this.db
      .from('client_documents')
      .select('*, clients(id, name, phone, whatsapp)')
      .eq('tenant_id', tenantId)
      .order('created_at', { ascending: false })
      .limit(1000);

    if (params?.clientId) query = query.eq('client_id', params.clientId);
    if (!canViewAllDocuments(access.role)) {
      query = query.eq('uploaded_by', access.userId);
    }

    const { data, error } = await query;
    if (error) throw new Error(error.message);

    let rows = (data || []) as ClientDocumentRow[];
    const search = params?.search?.trim().toLowerCase();
    if (search) {
      rows = rows.filter((row) => {
        const clientName = row.clients?.name?.toLowerCase() || '';
        const docName = row.name?.toLowerCase() || '';
        return clientName.includes(search) || docName.includes(search);
      });
    }
    return rows;
  }

  async getById(
    tenantId: string,
    documentId: string,
    access: AccessCtx
  ): Promise<ClientDocumentRow> {
    const { data, error } = await this.db
      .from('client_documents')
      .select('*, clients(id, name, phone, whatsapp)')
      .eq('tenant_id', tenantId)
      .eq('id', documentId)
      .single();

    if (error || !data) throw new Error('Documento não encontrado');
    const doc = data as ClientDocumentRow;
    this.assertCanAccess(doc, access);
    return doc;
  }

  resolveDiskPath(doc: ClientDocumentRow): string {
    const disk = diskPathFromUrl(doc.file_url);
    if (!disk || !fs.existsSync(disk)) {
      throw new Error('Arquivo não encontrado no servidor');
    }
    return disk;
  }

  async delete(tenantId: string, documentId: string, access: AccessCtx) {
    const doc = await this.getById(tenantId, documentId, access);
    const disk = diskPathFromUrl(doc.file_url);
    if (disk && fs.existsSync(disk)) {
      try {
        fs.unlinkSync(disk);
      } catch {
        /* ignore */
      }
    }

    const { error } = await this.db
      .from('client_documents')
      .delete()
      .eq('tenant_id', tenantId)
      .eq('id', documentId);

    if (error) throw new Error(error.message);
    return { deleted: true };
  }

  private async loadMediaBase64(tenantId: string, messageId: string): Promise<{
    base64: string;
    mimetype: string;
    fileName: string;
    message: Record<string, unknown>;
  }> {
    const { data: message } = await this.db
      .from('messages')
      .select(
        '*, whatsapp_instances(id, name, instance_name, phone_number, admin_only, settings, integration_type)'
      )
      .eq('id', messageId)
      .eq('tenant_id', tenantId)
      .single();

    if (!message) throw new Error('Mensagem não encontrada');
    const archivableTypes = ['document', 'image', 'video'];
    if (!archivableTypes.includes(message.type)) {
      throw new Error('Só é possível arquivar documentos, imagens ou vídeos');
    }

    const instanceRow = message.whatsapp_instances as {
      instance_name?: string;
      name?: string | null;
      phone_number?: string | null;
      integration_type?: string | null;
      settings?: Record<string, unknown> | null;
    } | null;

    const resolved = await resolveMessageMedia({
      type: message.type,
      media_url: message.media_url as string | null,
      media_mime_type: message.media_mime_type as string | null,
      media_filename: message.media_filename as string | null,
      metadata: message.metadata as Record<string, unknown> | null,
      whatsapp_instances: instanceRow,
    });

    return {
      ...resolved,
      message,
    };
  }

  /**
   * Cliente ligado a uma conversa, criando-o se ainda não existir. A ficha de
   * cadastro usa isto para saber onde arquivar os documentos no momento em que
   * o atendente inicia a conversa.
   */
  async resolveClientForConversation(
    tenantId: string,
    userId: string,
    conversationId: string
  ): Promise<{ clientId: string; clientName: string }> {
    const { data: conversation } = await this.db
      .from('conversations')
      .select('id, client_id, contact_name, contact_phone, is_group')
      .eq('id', conversationId)
      .eq('tenant_id', tenantId)
      .maybeSingle();

    if (!conversation) throw new Error('Conversa não encontrada');
    return this.resolveOrCreateClient(tenantId, userId, conversation);
  }

  private async resolveOrCreateClient(
    tenantId: string,
    userId: string,
    conversation: {
      id: string;
      client_id?: string | null;
      contact_name?: string | null;
      contact_phone?: string | null;
      is_group?: boolean | null;
    }
  ): Promise<{ clientId: string; clientName: string }> {
    if (conversation.is_group) {
      throw new Error('Não é possível arquivar documentos de grupos');
    }

    if (conversation.client_id) {
      const { data: client } = await this.db
        .from('clients')
        .select('id, name')
        .eq('id', conversation.client_id)
        .eq('tenant_id', tenantId)
        .single();
      if (client) {
        return { clientId: client.id, clientName: client.name?.trim() || 'Cliente' };
      }
    }

    const phone = conversation.contact_phone?.replace(/\D/g, '')
      ? conversation.contact_phone
      : undefined;

    if (phone) {
      const { data: existing } = await this.db
        .from('clients')
        .select('id, name')
        .eq('tenant_id', tenantId)
        .or(`whatsapp.eq.${phone},phone.eq.${phone}`)
        .maybeSingle();

      if (existing) {
        await this.db
          .from('conversations')
          .update({ client_id: existing.id })
          .eq('id', conversation.id);
        return {
          clientId: existing.id,
          clientName: existing.name?.trim() || conversation.contact_name || 'Cliente',
        };
      }
    }

    const displayName =
      conversation.contact_name?.trim() && conversation.contact_name.trim() !== 'Contato'
        ? conversation.contact_name.trim()
        : 'Contato WhatsApp';

    const { data: client, error } = await this.db
      .from('clients')
      .insert({
        tenant_id: tenantId,
        name: displayName,
        whatsapp: phone,
        phone,
        origin: 'whatsapp',
        assigned_to: userId,
      })
      .select('id, name')
      .single();

    if (error || !client) throw new Error(error?.message || 'Erro ao criar cliente');

    await this.db
      .from('conversations')
      .update({ client_id: client.id })
      .eq('id', conversation.id);

    return { clientId: client.id, clientName: client.name?.trim() || displayName };
  }

  async archiveFromMessage(
    tenantId: string,
    userId: string,
    messageId: string
  ): Promise<ClientDocumentRow> {
    const { data: alreadyByUrl } = await this.db
      .from('client_documents')
      .select('id, name')
      .eq('tenant_id', tenantId)
      .ilike('file_url', `%${messageId}_%`)
      .limit(1)
      .maybeSingle();

    if (alreadyByUrl) {
      throw new Error('Este documento já foi arquivado na Documentação');
    }

    const { data: alreadyByMessage, error: alreadyByMessageError } = await this.db
      .from('client_documents')
      .select('id, name')
      .eq('tenant_id', tenantId)
      .eq('message_id', messageId)
      .limit(1)
      .maybeSingle();

    if (!alreadyByMessageError && alreadyByMessage) {
      throw new Error('Este documento já foi arquivado na Documentação');
    }

    const media = await this.loadMediaBase64(tenantId, messageId);
    const message = media.message;

    const { data: conversation } = await this.db
      .from('conversations')
      .select('id, client_id, contact_name, contact_phone, is_group, instance_id')
      .eq('id', message.conversation_id as string)
      .eq('tenant_id', tenantId)
      .single();

    if (!conversation) throw new Error('Conversa não encontrada');

    let instance = message.whatsapp_instances as {
      name?: string | null;
      instance_name?: string | null;
      phone_number?: string | null;
    } | null;

    if (!isNexusAtendimentoInstance(instance) && conversation.instance_id) {
      const { data: instanceRow } = await this.db
        .from('whatsapp_instances')
        .select('name, instance_name, phone_number')
        .eq('id', conversation.instance_id)
        .maybeSingle();
      instance = instanceRow;
    }

    const isOficial = isNexusAtendimentoInstance(instance);
    const source = isOficial ? DOCUMENT_SOURCE_NEXUS_OFICIAL : DOCUMENT_SOURCE_OUTROS;

    const { clientId, clientName } = await this.resolveOrCreateClient(
      tenantId,
      userId,
      conversation
    );

    const buffer = Buffer.from(media.base64, 'base64');
    const ext = extensionFrom(media.fileName, media.mimetype);
    const baseName = sanitizeFileBase(clientName);
    const displayName = `${baseName}${ext}`;

    const dir = documentsDir(tenantId, clientId);
    fs.mkdirSync(dir, { recursive: true });

    const diskFileName = `${isOficial ? 'pj_' : ''}${messageId}_${displayName}`;
    const fullPath = path.join(dir, diskFileName);
    fs.writeFileSync(fullPath, buffer);

    const fileUrl = publicFileUrl(tenantId, clientId, diskFileName);
    try {
      const row = await this.insertArchivedDocument({
        tenant_id: tenantId,
        client_id: clientId,
        name: displayName,
        file_url: fileUrl,
        file_type: media.mimetype.slice(0, 50),
        file_size: buffer.length,
        uploaded_by: userId,
      });
      if (isOficial) {
        try {
          await this.db
            .from('client_documents')
            .update({ source: DOCUMENT_SOURCE_NEXUS_OFICIAL })
            .eq('id', row.id)
            .eq('tenant_id', tenantId);
        } catch {
          /* coluna source pode não existir; o prefixo pj_ já classifica a listagem */
        }
      }
      return { ...row, source };
    } catch (err) {
      try {
        fs.unlinkSync(fullPath);
      } catch {
        /* ignore */
      }
      throw err;
    }
  }

  /**
   * Arquiva um arquivo que já está em disco (hoje: os documentos que o cliente
   * anexou na ficha de cadastro). Diferente de archiveFromMessage, aqui não há
   * mensagem de WhatsApp por trás — a origem é o próprio cadastro.
   */
  async archiveExternalFile(params: {
    tenantId: string;
    userId: string | null;
    clientId: string;
    sourcePath: string;
    displayName: string;
    mimetype: string;
  }): Promise<ClientDocumentRow> {
    const { tenantId, userId, clientId, sourcePath, displayName, mimetype } = params;

    const ext = extensionFrom(sourcePath, mimetype);
    const name = `${sanitizeFileBase(displayName)}${ext}`;

    const dir = documentsDir(tenantId, clientId);
    fs.mkdirSync(dir, { recursive: true });

    const diskFileName = `ficha_${crypto.randomUUID()}_${name}`;
    const fullPath = path.join(dir, diskFileName);
    fs.copyFileSync(sourcePath, fullPath);

    try {
      return await this.insertArchivedDocument({
        tenant_id: tenantId,
        client_id: clientId,
        name,
        file_url: publicFileUrl(tenantId, clientId, diskFileName),
        file_type: mimetype.slice(0, 50),
        file_size: fs.statSync(fullPath).size,
        uploaded_by: userId,
      });
    } catch (err) {
      try {
        fs.unlinkSync(fullPath);
      } catch {
        /* ignore */
      }
      throw err;
    }
  }

  private async insertArchivedDocument(
    payload: Record<string, unknown>
  ): Promise<ClientDocumentRow> {
    const { data, error } = await this.db
      .from('client_documents')
      .insert(payload)
      .select('*, clients(id, name, phone, whatsapp)')
      .single();
    if (error || !data) {
      throw new Error(error?.message || 'Erro ao salvar documento');
    }
    return data as ClientDocumentRow;
  }
}

export const clientDocumentService = new ClientDocumentService();
