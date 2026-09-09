import { getSupabaseAdmin } from '../../infrastructure/database/supabase.js';
import { NEXUS_WELCOME_AUTOMATION } from '../automations/nexus-welcome.flow.js';
import type { JwtPayload } from '../../shared/types/index.js';

export class AutomationService {
  private db = getSupabaseAdmin();

  async ensureDefaults(tenantId: string, userId: string) {
    const { count } = await this.db
      .from('automations')
      .select('id', { count: 'exact', head: true })
      .eq('tenant_id', tenantId);

    if ((count || 0) > 0) return;

    await this.db.from('automations').insert({
      tenant_id: tenantId,
      name: NEXUS_WELCOME_AUTOMATION.name,
      description: NEXUS_WELCOME_AUTOMATION.description,
      trigger_type: NEXUS_WELCOME_AUTOMATION.trigger_type,
      trigger_config: NEXUS_WELCOME_AUTOMATION.trigger_config,
      flow: NEXUS_WELCOME_AUTOMATION.flow,
      is_active: true,
      created_by: userId,
    });
  }

  async list(tenantId: string, user: JwtPayload) {
    await this.ensureDefaults(tenantId, user.userId);

    const { data, error } = await this.db
      .from('automations')
      .select('*')
      .eq('tenant_id', tenantId)
      .order('created_at', { ascending: true });

    if (error) throw new Error(error.message);
    return data || [];
  }

  async ensureActiveForWhatsAppTenants() {
    const { data: instances } = await this.db
      .from('whatsapp_instances')
      .select('tenant_id');

    const tenantIds = [...new Set((instances || []).map((row) => row.tenant_id as string).filter(Boolean))];

    for (const tenantId of tenantIds) {
      const { count: activeCount } = await this.db
        .from('automations')
        .select('id', { count: 'exact', head: true })
        .eq('tenant_id', tenantId)
        .eq('is_active', true)
        .eq('trigger_type', 'message_received');

      if ((activeCount || 0) > 0) continue;

      const { data: existing } = await this.db
        .from('automations')
        .select('id')
        .eq('tenant_id', tenantId)
        .eq('trigger_type', 'message_received')
        .order('created_at', { ascending: true })
        .limit(1)
        .maybeSingle();

      if (existing?.id) {
        await this.db.from('automations').update({ is_active: true }).eq('id', existing.id);
        console.log(`[Automation] ativada automaticamente tenant=${tenantId}`);
        continue;
      }

      await this.db.from('automations').insert({
        tenant_id: tenantId,
        name: NEXUS_WELCOME_AUTOMATION.name,
        description: NEXUS_WELCOME_AUTOMATION.description,
        trigger_type: NEXUS_WELCOME_AUTOMATION.trigger_type,
        trigger_config: NEXUS_WELCOME_AUTOMATION.trigger_config,
        flow: NEXUS_WELCOME_AUTOMATION.flow,
        is_active: true,
      });
      console.log(`[Automation] criada e ativada tenant=${tenantId}`);
    }
  }

  async getById(tenantId: string, id: string) {
    const { data, error } = await this.db
      .from('automations')
      .select('*')
      .eq('tenant_id', tenantId)
      .eq('id', id)
      .single();

    if (error) throw new Error(error.message);
    return data;
  }

  async toggle(tenantId: string, id: string, isActive: boolean) {
    const { data, error } = await this.db
      .from('automations')
      .update({ is_active: isActive })
      .eq('tenant_id', tenantId)
      .eq('id', id)
      .select()
      .single();

    if (error) throw new Error(error.message);
    return data;
  }

  async getLogs(tenantId: string, automationId: string, limit = 20) {
    const automation = await this.getById(tenantId, automationId);

    const { data, error } = await this.db
      .from('automation_logs')
      .select('*')
      .eq('automation_id', automation.id)
      .order('executed_at', { ascending: false })
      .limit(limit);

    if (error) throw new Error(error.message);
    return data || [];
  }
}
