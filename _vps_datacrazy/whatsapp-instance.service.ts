import { getSupabaseAdmin } from '../../infrastructure/database/supabase.js';
import { config } from '../../config/index.js';
import { evolutionApi } from '../../infrastructure/evolution/evolution-api.service.js';
import {
  listMessageTemplatesForInstance,
  validateMetaAccessToken,
  type MetaTemplate,
} from '../../infrastructure/meta/meta-cloud.service.js';
import { isAdminOnlyInstance, getIntegrationType } from './whatsapp-access.service.js';
import {
  buildInstanceWebhookUrl,
  getWebhookEvents,
} from './whatsapp-webhook.service.js';

const WEBHOOK_EVENTS = getWebhookEvents();

export class WhatsappInstanceService {
  private db = getSupabaseAdmin();

  private async setupWebhook(instanceName: string, events: string[] = [...WEBHOOK_EVENTS]) {
    const webhookUrl = buildInstanceWebhookUrl(instanceName);
    try {
      await evolutionApi.setWebhook(instanceName, webhookUrl, events);
    } catch (err) {
      console.warn(
        `[WhatsApp] webhook ${instanceName}:`,
        err instanceof Error ? err.message : err
      );
    }
  }

  /** Cloud: inbound via Meta; Evolution também envia MESSAGES_UPSERT (só fromMe é aceito). */
  private async setupCloudWebhook(instanceName: string) {
    await this.setupWebhook(instanceName, [
      'CONNECTION_UPDATE',
      'QRCODE_UPDATED',
      'MESSAGES_UPSERT',
      'MESSAGES_UPDATE',
    ]);
  }

  private async resolveStatus(instanceName: string): Promise<'connected' | 'disconnected' | 'connecting'> {
    try {
      const state = (await evolutionApi.getInstanceStatus(instanceName)) as {
        instance?: { state?: string };
        state?: string;
      };
      const raw = state?.instance?.state || state?.state || '';
      if (String(raw).toLowerCase() === 'open') return 'connected';
      return 'connecting';
    } catch {
      return 'connected';
    }
  }

  /** Cloud / Coexistence (WHATSAPP-BUSINESS): busca templates do número na Meta via Evolution. */
  private isWhatsappCoexInstance(instance: {
    integration_type?: string | null;
    settings?: Record<string, unknown> | null;
  }): boolean {
    return getIntegrationType(instance) === 'whatsapp-cloud';
  }

  async syncTemplatesForCoexInstance(
    tenantId: string,
    instanceId: string,
    instanceName: string
  ): Promise<{ templates: MetaTemplate[]; count: number }> {
    const templates = await listMessageTemplatesForInstance(instanceName);
    const { data: row } = await this.db
      .from('whatsapp_instances')
      .select('settings')
      .eq('id', instanceId)
      .eq('tenant_id', tenantId)
      .maybeSingle();

    const prev =
      row?.settings && typeof row.settings === 'object' && !Array.isArray(row.settings)
        ? (row.settings as Record<string, unknown>)
        : {};

    await this.db
      .from('whatsapp_instances')
      .update({
        settings: {
          ...prev,
          templates_synced_at: new Date().toISOString(),
          templates_count: templates.length,
          templates: templates.map((t) => ({
            name: t.name,
            language: t.language,
            category: t.category,
            status: t.status,
            header: t.header,
            body: t.body,
            footer: t.footer,
            header_variable_count: t.header_variable_count,
            body_variable_count: t.body_variable_count,
            variable_count: t.variable_count,
          })),
        },
        updated_at: new Date().toISOString(),
      })
      .eq('id', instanceId)
      .eq('tenant_id', tenantId);

    console.log(
      `[WhatsApp] templates Coex sincronizados (${instanceName}): ${templates.length}`
    );
    return { templates, count: templates.length };
  }

  private async syncTemplatesAfterUpsert(
    tenantId: string,
    instanceName: string,
    instance: { id?: string; integration_type?: string | null; settings?: Record<string, unknown> | null } | null
  ) {
    if (!instance?.id || !this.isWhatsappCoexInstance(instance)) return;
    try {
      await this.syncTemplatesForCoexInstance(tenantId, instance.id, instanceName);
    } catch (err) {
      console.warn(
        `[WhatsApp] sync templates Coex (${instanceName}):`,
        err instanceof Error ? err.message : err
      );
    }
  }

  async ensureConfiguredCloudInstance(tenantId: string) {
    const cloud = config.whatsapp.cloud;
    if (!cloud.instanceName) return null;

    const allowedSlugs = cloud.tenantSlugs;
    if (allowedSlugs.length) {
      const { data: tenant } = await this.db.from('tenants').select('slug').eq('id', tenantId).single();
      if (!tenant?.slug || !allowedSlugs.includes(tenant.slug)) {
        // Remove Cloud deste tenant (ex.: NEXUS) — fica só no(s) slug(s) permitido(s)
        await this.unlinkCloudInstanceFromTenant(tenantId, cloud.instanceName);
        return null;
      }
    }

    // Admin excluiu a Cloud neste workspace — não recria automaticamente
    if (await this.isCloudDisabledForTenant(tenantId)) {
      return null;
    }

    const { data: existing } = await this.db
      .from('whatsapp_instances')
      .select('*')
      .eq('tenant_id', tenantId)
      .eq('instance_name', cloud.instanceName)
      .maybeSingle();

    await this.syncCloudCredentialsIfConfigured(cloud.instanceName);
    await this.setupCloudWebhook(cloud.instanceName);
    const status = await this.resolveStatus(cloud.instanceName);
    const cloudHealth = await this.checkCloudInstanceHealth(cloud.instanceName);

    let phoneNumber = cloud.phoneNumber || existing?.phone_number || null;
    if (!phoneNumber) {
      try {
        const details = await evolutionApi.fetchInstanceDetails(cloud.instanceName);
        if (details?.number) phoneNumber = details.number;
      } catch {
        // opcional
      }
    }

    const payload = {
      name: cloud.displayName,
      instance_name: cloud.instanceName,
      status,
      phone_number: phoneNumber,
      admin_only: cloud.adminOnly,
      integration_type: 'whatsapp-cloud',
      settings: {
        evolution_instance_id: cloud.instanceId || null,
        integration: 'WHATSAPP-BUSINESS',
        admin_only: cloud.adminOnly,
        integration_type: 'whatsapp-cloud',
        cloud_health: cloudHealth,
      },
      qr_code: null,
      last_connected_at: status === 'connected' ? new Date().toISOString() : null,
    };

    return this.upsertInstanceRow(tenantId, cloud.instanceName, payload, existing?.id).then(
      async (row) => {
        const settings =
          existing?.settings && typeof existing.settings === 'object'
            ? (existing.settings as Record<string, unknown>)
            : {};
        // Só busca templates Coex na criação / se ainda não sincronizou
        if (!settings.templates_synced_at) {
          await this.syncTemplatesAfterUpsert(tenantId, cloud.instanceName, {
            id: row?.id as string | undefined,
            integration_type: 'whatsapp-cloud',
            settings: payload.settings,
          });
        }
        return row;
      }
    );
  }

  private async getTenantSettings(tenantId: string): Promise<Record<string, unknown>> {
    const { data } = await this.db.from('tenants').select('settings').eq('id', tenantId).single();
    const settings = data?.settings;
    if (settings && typeof settings === 'object' && !Array.isArray(settings)) {
      return settings as Record<string, unknown>;
    }
    return {};
  }

  private async isCloudDisabledForTenant(tenantId: string): Promise<boolean> {
    const settings = await this.getTenantSettings(tenantId);
    return settings.whatsapp_cloud_disabled === true;
  }

  private async setCloudDisabledForTenant(tenantId: string, disabled: boolean) {
    const settings = await this.getTenantSettings(tenantId);
    const next = { ...settings, whatsapp_cloud_disabled: disabled };
    await this.db.from('tenants').update({ settings: next }).eq('id', tenantId);
  }

  /**
   * Remove a instância Cloud deste tenant (ex.: NEXUS) sem tocar na Evolution/Meta.
   * Conversas locais desse tenant na Cloud são removidas em cascade com a linha da instância.
   */
  private async unlinkCloudInstanceFromTenant(tenantId: string, instanceName: string) {
    await this.db
      .from('whatsapp_instances')
      .delete()
      .eq('tenant_id', tenantId)
      .eq('instance_name', instanceName);
  }

  private async upsertInstanceRow(
    tenantId: string,
    instanceName: string,
    payload: Record<string, unknown>,
    existingId?: string
  ) {
    if (existingId) {
      const { data, error } = await this.db
        .from('whatsapp_instances')
        .update(payload)
        .eq('id', existingId)
        .select()
        .single();
      if (!error) return data;
      if (!this.isMissingColumnError(error.message)) throw new Error(error.message);
      const fallback = this.stripAccessColumns(payload);
      const retry = await this.db.from('whatsapp_instances').update(fallback).eq('id', existingId).select().single();
      if (retry.error) throw new Error(retry.error.message);
      return retry.data;
    }

    const { data, error } = await this.db
      .from('whatsapp_instances')
      .insert({ tenant_id: tenantId, ...payload, is_active: true })
      .select()
      .single();

    if (!error) return data;
    if (!this.isMissingColumnError(error.message)) throw new Error(error.message);

    const fallback = this.stripAccessColumns(payload);
    const retry = await this.db
      .from('whatsapp_instances')
      .insert({ tenant_id: tenantId, ...fallback, is_active: true })
      .select()
      .single();
    if (retry.error) throw new Error(retry.error.message);
    return retry.data;
  }

  private isMissingColumnError(message: string) {
    return /admin_only|integration_type|column/i.test(message);
  }

  private stripAccessColumns(payload: Record<string, unknown>) {
    const { admin_only: _a, integration_type: _i, ...rest } = payload;
    return rest;
  }

  async ensureCloudCredentialsSynced(instanceName: string) {
    await this.syncCloudCredentialsIfConfigured(instanceName);
  }

  private async syncCloudCredentialsIfConfigured(instanceName: string) {
    const cloud = config.whatsapp.cloud;
    if (!cloud.metaAccessToken || !cloud.metaPhoneNumberId || !cloud.metaBusinessId) return;

    const details = await evolutionApi.fetchInstanceDetails(instanceName);
    const currentToken = details?.token;
    if (currentToken === cloud.metaAccessToken && details?.number === cloud.metaPhoneNumberId) return;

    await evolutionApi.recreateCloudInstance({
      instanceName,
      metaAccessToken: cloud.metaAccessToken,
      phoneNumberId: cloud.metaPhoneNumberId,
      businessId: cloud.metaBusinessId,
    });
  }

  async checkCloudInstanceHealth(instanceName: string): Promise<{ ok: boolean; error?: string }> {
    const cloud = config.whatsapp.cloud;
    if (cloud.instanceName && instanceName === cloud.instanceName && cloud.metaAccessToken) {
      const tokenHealth = await validateMetaAccessToken();
      if (!tokenHealth.ok) return tokenHealth;
    }

    const details = await evolutionApi.fetchInstanceDetails(instanceName);
    if (!details) {
      return { ok: false, error: 'Instância não encontrada na Evolution API' };
    }

    if (details.integration !== 'WHATSAPP-BUSINESS') {
      return { ok: true };
    }

    const token = details.token || '';
    if (token && !/^EAA[A-Za-z0-9]/i.test(token)) {
      return {
        ok: false,
        error:
          'Token Meta inválido na Evolution. Use o token permanente da Meta (EAA...) e o Phone Number ID — não o ID da instância Evolution.',
      };
    }

    return { ok: true };
  }

  async linkCloudInstance(
    tenantId: string,
    input: {
      instance_name: string;
      name: string;
      evolution_instance_id?: string;
      admin_only?: boolean;
    }
  ) {
    const instanceName = input.instance_name.trim();
    if (!instanceName) throw new Error('Nome da instância é obrigatório');

    // Reativa Cloud neste workspace (admin pediu de volta)
    await this.setCloudDisabledForTenant(tenantId, false);

    await this.setupWebhook(instanceName);
    const status = await this.resolveStatus(instanceName);

    const { data: existing } = await this.db
      .from('whatsapp_instances')
      .select('id')
      .eq('tenant_id', tenantId)
      .eq('instance_name', instanceName)
      .maybeSingle();

    const adminOnly = input.admin_only ?? true;
    const payload = {
      name: input.name,
      instance_name: instanceName,
      status,
      admin_only: adminOnly,
      integration_type: 'whatsapp-cloud',
      settings: {
        evolution_instance_id: input.evolution_instance_id || null,
        integration: 'WHATSAPP-BUSINESS',
        admin_only: adminOnly,
        integration_type: 'whatsapp-cloud',
      },
      qr_code: null,
      last_connected_at: status === 'connected' ? new Date().toISOString() : null,
    };

    return this.upsertInstanceRow(tenantId, instanceName, payload, existing?.id).then(
      async (row) => {
        await this.syncTemplatesAfterUpsert(tenantId, instanceName, {
          id: row?.id as string | undefined,
          integration_type: 'whatsapp-cloud',
          settings: payload.settings,
        });
        return row;
      }
    );
  }

  private async deleteRowsByInstance(table: string, instanceId: string) {
    for (let i = 0; i < 200; i++) {
      const { data, error } = await this.db
        .from(table)
        .select('id')
        .eq('instance_id', instanceId)
        .limit(400);
      if (error) throw new Error(error.message);
      if (!data?.length) return;
      const { error: delErr } = await this.db
        .from(table)
        .delete()
        .in(
          'id',
          data.map((row) => row.id)
        );
      if (delErr) throw new Error(delErr.message);
      if (data.length < 400) return;
    }
  }

  /** Remove dependências locais antes de apagar a conexão (FK de messages.instance_id). */
  private async purgeInstanceLocalData(tenantId: string, instanceId: string) {
    await this.db
      .from('messages')
      .update({ quoted_message_id: null })
      .eq('instance_id', instanceId);

    await this.deleteRowsByInstance('messages', instanceId);

    const { error: convErr } = await this.db
      .from('conversations')
      .delete()
      .eq('instance_id', instanceId);
    if (convErr) throw new Error(convErr.message);

    await this.db.from('campaigns').update({ instance_id: null }).eq('instance_id', instanceId);
    await this.db.from('webhook_events').delete().eq('instance_id', instanceId);
    await this.db.from('whatsapp_instance_assignments').delete().eq('instance_id', instanceId);

    const leftover = await this.db
      .from('messages')
      .select('id', { count: 'exact', head: true })
      .eq('instance_id', instanceId);
    if ((leftover.count || 0) > 0) {
      throw new Error('Ainda há mensagens vinculadas a esta conexão. Tente excluir novamente.');
    }
    void tenantId;
  }

  async deleteInstance(tenantId: string, instanceId: string) {
    const { data: instance } = await this.db
      .from('whatsapp_instances')
      .select('*')
      .eq('tenant_id', tenantId)
      .eq('id', instanceId)
      .single();

    if (!instance) throw new Error('Instância não encontrada');

    const cloud = config.whatsapp.cloud;
    const isManagedCloud =
      Boolean(cloud.instanceName) && instance.instance_name === cloud.instanceName;

    const integrationType = getIntegrationType(instance);

    // Datacrazy / Cloud gerenciada: só desvincula do workspace (não apaga na Meta/Datacrazy)
    if (isManagedCloud || integrationType === 'datacrazy') {
    await this.purgeInstanceLocalData(tenantId, instanceId);

    const { error } = await this.db
        .from('whatsapp_instances')
        .delete()
        .eq('id', instanceId)
        .eq('tenant_id', tenantId);

      if (error) throw new Error(error.message);

      if (isManagedCloud) {
        await this.setCloudDisabledForTenant(tenantId, true);
      }

      return {
        id: instanceId,
        name: instance.name,
        cloud_unlinked: isManagedCloud,
        datacrazy_unlinked: integrationType === 'datacrazy',
      };
    }

    try {
      await evolutionApi.logoutInstance(instance.instance_name);
    } catch (err) {
      console.warn(
        `[WhatsApp] logout before delete ${instance.instance_name}:`,
        err instanceof Error ? err.message : err
      );
    }

    try {
      await evolutionApi.deleteInstance(instance.instance_name);
    } catch (err) {
      console.warn(
        `[WhatsApp] evolution delete ${instance.instance_name}:`,
        err instanceof Error ? err.message : err
      );
    }

    await this.purgeInstanceLocalData(tenantId, instanceId);

    const { error } = await this.db
      .from('whatsapp_instances')
      .delete()
      .eq('id', instanceId)
      .eq('tenant_id', tenantId);

    if (error) throw new Error(error.message);

    return { id: instanceId, name: instance.name };
  }

  async restoreConfiguredCloudInstance(tenantId: string) {
    await this.setCloudDisabledForTenant(tenantId, false);
    const row = await this.ensureConfiguredCloudInstance(tenantId);
    if (row?.id && row.instance_name) {
      await this.syncTemplatesAfterUpsert(tenantId, String(row.instance_name), {
        id: String(row.id),
        integration_type: 'whatsapp-cloud',
        settings: (row.settings as Record<string, unknown>) || null,
      });
    }
    return row;
  }

  async getRestrictedInstanceIds(tenantId: string, userRole: string): Promise<string[]> {
    if (userRole === 'admin') return [];

    const { data } = await this.db
      .from('whatsapp_instances')
      .select('id, admin_only, settings')
      .eq('tenant_id', tenantId);

    return (data || []).filter((row) => isAdminOnlyInstance(row)).map((row) => row.id);
  }
}

export const whatsappInstanceService = new WhatsappInstanceService();
