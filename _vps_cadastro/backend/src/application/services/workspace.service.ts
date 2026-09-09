import { getSupabaseAdmin } from '../../infrastructure/database/supabase.js';
import {
  COBRANCA_COMPANIES,
  NEXUS_20_NAME,
  NEXUS_20_SLUG,
  SETOR_COBRANCA_NAME,
  SETOR_COBRANCA_SLUG,
  WORKSPACE_TYPE_COBRANCA,
  WORKSPACE_TYPE_COBRANCA_SETOR,
  WORKSPACE_TYPE_CRM,
} from '../../shared/constants/workspaces.js';
import {
  parseSetorCobrancaSettings,
  SETOR_COBRANCA_DEFAULT_RELEASE_HOUR,
} from '../../shared/constants/setor-cobranca.js';
import {
  DEFAULT_PIPELINE_STAGES,
  NEXUS_20_PIPELINE_STAGES,
} from '../../shared/constants/pipeline-stages.js';
import type { Tenant, User, UserRole } from '../../shared/types/index.js';

export interface WorkspaceSummary {
  id: string;
  name: string;
  slug: string;
  workspace_type: string;
  logo_url?: string;
}

function isMissingMembershipsTable(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  if (error.code === '42P01' || error.code === 'PGRST205') return true;
  return /user_tenant_memberships/i.test(error.message || '');
}

const COBRANCA_SLUGS = new Set([NEXUS_20_SLUG, SETOR_COBRANCA_SLUG]);

export class WorkspaceService {
  private db = getSupabaseAdmin();

  private getWorkspaceType(tenant: { slug: string; settings?: Record<string, unknown> | null }): string {
    const fromSettings = tenant.settings?.workspace_type;
    if (typeof fromSettings === 'string') return fromSettings;
    if (tenant.slug === SETOR_COBRANCA_SLUG) return WORKSPACE_TYPE_COBRANCA_SETOR;
    return tenant.slug === NEXUS_20_SLUG ? WORKSPACE_TYPE_COBRANCA : WORKSPACE_TYPE_CRM;
  }

  private toWorkspaceSummary(tenant: Tenant): WorkspaceSummary {
    return {
      id: tenant.id,
      name: tenant.name,
      slug: tenant.slug,
      workspace_type: this.getWorkspaceType(tenant),
      logo_url: tenant.logo_url,
    };
  }

  async ensureNexus20Tenant(): Promise<Tenant> {
    const { data: existing } = await this.db
      .from('tenants')
      .select('*')
      .eq('slug', NEXUS_20_SLUG)
      .maybeSingle();

    if (existing) {
      await this.db
        .from('tenants')
        .update({
          name: NEXUS_20_NAME,
          settings: {
            ...(existing.settings as Record<string, unknown> | null),
            workspace_type: WORKSPACE_TYPE_COBRANCA,
            cobranca_companies: COBRANCA_COMPANIES.map((c) => c.id),
          },
        })
        .eq('id', existing.id);
      return existing as Tenant;
    }

    const { data: created, error } = await this.db
      .from('tenants')
      .insert({
        name: NEXUS_20_NAME,
        slug: NEXUS_20_SLUG,
        settings: {
          workspace_type: WORKSPACE_TYPE_COBRANCA,
          cobranca_companies: COBRANCA_COMPANIES.map((c) => c.id),
        },
      })
      .select()
      .single();

    if (error || !created) throw new Error(error?.message || 'Erro ao criar Nexus 2.0');

    const { data: pipeline } = await this.db
      .from('pipelines')
      .insert({ tenant_id: created.id, name: 'Cobranças', is_default: true })
      .select()
      .single();

    if (pipeline) {
      await this.db.from('pipeline_stages').insert(
        NEXUS_20_PIPELINE_STAGES.map((stage) => ({ ...stage, pipeline_id: pipeline.id }))
      );
    }

    return created as Tenant;
  }

  async ensureSetorCobrancaTenant(): Promise<Tenant> {
    const defaultSetorSettings = parseSetorCobrancaSettings(null);
    const { data: existing } = await this.db
      .from('tenants')
      .select('*')
      .eq('slug', SETOR_COBRANCA_SLUG)
      .maybeSingle();

    if (existing) {
      const prevSettings = (existing.settings as Record<string, unknown> | null) || {};
      const prevSetor = parseSetorCobrancaSettings(prevSettings.setor_cobranca);
      await this.db
        .from('tenants')
        .update({
          name: SETOR_COBRANCA_NAME,
          settings: {
            ...prevSettings,
            workspace_type: WORKSPACE_TYPE_COBRANCA_SETOR,
            cobranca_companies: COBRANCA_COMPANIES.map((c) => c.id),
            setor_cobranca: prevSetor,
          },
        })
        .eq('id', existing.id);
      return existing as Tenant;
    }

    const { data: created, error } = await this.db
      .from('tenants')
      .insert({
        name: SETOR_COBRANCA_NAME,
        slug: SETOR_COBRANCA_SLUG,
        settings: {
          workspace_type: WORKSPACE_TYPE_COBRANCA_SETOR,
          cobranca_companies: COBRANCA_COMPANIES.map((c) => c.id),
          setor_cobranca: {
            ...defaultSetorSettings,
            due_today_release_hour: SETOR_COBRANCA_DEFAULT_RELEASE_HOUR,
          },
        },
      })
      .select()
      .single();

    if (error || !created) throw new Error(error?.message || 'Erro ao criar workspace Cobrança');

    const { data: pipeline } = await this.db
      .from('pipelines')
      .insert({ tenant_id: created.id, name: 'Cobranças', is_default: true })
      .select()
      .single();

    if (pipeline) {
      await this.db.from('pipeline_stages').insert(
        DEFAULT_PIPELINE_STAGES.map((stage) => ({ ...stage, pipeline_id: pipeline.id }))
      );
    }

    return created as Tenant;
  }

  /**
   * Workspaces que o admin pode atribuir a funcionários:
   * Nexus CRM + Nexus 2.0 + Setor Cobrança.
   */
  async listAssignableWorkspaces(currentTenantId: string): Promise<WorkspaceSummary[]> {
    const current = await this.getTenant(currentTenantId);
    const nexus20 = await this.ensureNexus20Tenant();
    const setor = await this.ensureSetorCobrancaTenant();
    const list: WorkspaceSummary[] = [];

    if (COBRANCA_SLUGS.has(current.slug)) {
      const { data: crmTenants } = await this.db
        .from('tenants')
        .select('*')
        .order('created_at', { ascending: true });
      const crm = (crmTenants || []).find((t) => !COBRANCA_SLUGS.has(t.slug));
      if (crm) list.push(this.toWorkspaceSummary(crm as Tenant));
    } else {
      list.push(this.toWorkspaceSummary(current));
    }

    list.push(this.toWorkspaceSummary(nexus20));
    list.push(this.toWorkspaceSummary(setor));

    const unique = new Map(list.map((w) => [w.id, w]));
    return [...unique.values()];
  }

  async ensureMembership(userId: string, tenantId: string, role: UserRole) {
    const { error } = await this.db.from('user_tenant_memberships').upsert(
      { user_id: userId, tenant_id: tenantId, role },
      { onConflict: 'user_id,tenant_id' }
    );
    if (isMissingMembershipsTable(error)) return;
    if (error) throw new Error(error.message);
  }

  async setUserWorkspaceMemberships(
    userId: string,
    role: UserRole,
    workspaceIds: string[],
    allowedWorkspaceIds: string[]
  ) {
    const allowed = new Set(allowedWorkspaceIds);
    const unique = [...new Set(workspaceIds.filter(Boolean))];
    if (!unique.length) {
      throw new Error('Selecione ao menos um workspace (Nexus CRM, Nexus 2.0 e/ou Cobrança)');
    }
    for (const id of unique) {
      if (!allowed.has(id)) {
        throw new Error('Um ou mais workspaces selecionados são inválidos');
      }
    }

    const { error: delError } = await this.db
      .from('user_tenant_memberships')
      .delete()
      .eq('user_id', userId);
    if (isMissingMembershipsTable(delError)) return unique;
    if (delError) throw new Error(delError.message);

    for (const tenantId of unique) {
      await this.ensureMembership(userId, tenantId, role);
    }
    return unique;
  }

  async listMembershipTenantIds(userId: string): Promise<string[]> {
    const { data, error } = await this.db
      .from('user_tenant_memberships')
      .select('tenant_id')
      .eq('user_id', userId);

    if (isMissingMembershipsTable(error)) return [];
    if (error) throw new Error(error.message);
    return (data || []).map((row) => row.tenant_id as string);
  }

  /**
   * Garante membership do tenant primário.
   * Não concede Nexus 2.0 automaticamente — isso é definido em Atribuições.
   */
  async syncUserWorkspaces(user: User & { role: UserRole; email?: string }) {
    await this.ensureMembership(user.id, user.tenant_id, user.role);

    // Se o usuário ainda não tem nenhuma membership além do primário (legado),
    // mantém só o primário. Admins antigos que já tinham sync automático
    // continuam com as memberships já gravadas no banco.
    const existing = await this.listMembershipTenantIds(user.id);
    if (!existing.length) {
      await this.ensureMembership(user.id, user.tenant_id, user.role);
    }
  }

  async listWorkspaces(userId: string, primaryTenantId: string): Promise<WorkspaceSummary[]> {
    const { data: user } = await this.db
      .from('users')
      .select('id, tenant_id, role, email')
      .eq('id', userId)
      .single();

    if (!user) throw new Error('Usuário não encontrado');

    // Admin enxerga e troca entre todos os workspaces ativos
    if (user.role === 'admin') {
      const { data: tenants, error: tenantsError } = await this.db
        .from('tenants')
        .select('*')
        .eq('is_active', true)
        .order('name', { ascending: true });
      if (tenantsError) throw new Error(tenantsError.message);
      return (tenants || []).map((tenant) => this.toWorkspaceSummary(tenant as Tenant));
    }

    await this.syncUserWorkspaces(user as User & { role: UserRole });

    const { data: memberships, error } = await this.db
      .from('user_tenant_memberships')
      .select('tenant_id, tenants!user_tenant_memberships_tenant_id_fkey(*)')
      .eq('user_id', userId);

    if (isMissingMembershipsTable(error)) {
      const { data: current } = await this.db
        .from('tenants')
        .select('*')
        .eq('id', primaryTenantId || user.tenant_id)
        .single();
      return current ? [this.toWorkspaceSummary(current as Tenant)] : [];
    }

    if (error) throw new Error(error.message);

    const workspaces = (memberships || [])
      .map((row) => row.tenants as unknown as Tenant | null)
      .filter(Boolean)
      .map((tenant) => this.toWorkspaceSummary(tenant!));

    // Se não há memberships, usa só o tenant primário (usuário legado)
    if (!workspaces.length) {
      const { data: primary } = await this.db
        .from('tenants')
        .select('*')
        .eq('id', user.tenant_id)
        .maybeSingle();
      if (primary) workspaces.push(this.toWorkspaceSummary(primary as Tenant));
    }

    const unique = new Map(workspaces.map((w) => [w.id, w]));
    return [...unique.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }

  async assertWorkspaceAccess(userId: string, tenantId: string) {
    const workspaces = await this.listWorkspaces(userId, tenantId);
    if (!workspaces.some((w) => w.id === tenantId)) {
      throw new Error('Sem permissão para esta empresa');
    }
  }

  async getTenant(tenantId: string): Promise<Tenant> {
    const { data, error } = await this.db.from('tenants').select('*').eq('id', tenantId).single();
    if (error || !data) throw new Error('Empresa não encontrada');
    return data as Tenant;
  }
}

export const workspaceService = new WorkspaceService();
