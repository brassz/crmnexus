import bcrypt from 'bcryptjs';
import { getSupabaseAdmin } from '../../infrastructure/database/supabase.js';
import type { UserRole } from '../../shared/types/index.js';
import { COBRANCA_COMPANY_DEFS } from '../../shared/constants/cobranca-companies.js';
import { workspaceService } from './workspace.service.js';

const ALLOWED_ROLES: UserRole[] = ['admin', 'attendant', 'manager', 'financial', 'marketing'];
const VALID_COBRANCA_COMPANIES = new Set(COBRANCA_COMPANY_DEFS.map((c) => c.id));

function parseCobrancaCompanyIds(settings: unknown): string[] {
  const ids = (settings as Record<string, unknown> | null)?.cobranca_company_ids;
  if (!Array.isArray(ids)) return [];
  return ids.filter((id): id is string => typeof id === 'string' && VALID_COBRANCA_COMPANIES.has(id as never));
}

export class UserService {
  private db = getSupabaseAdmin();

  private async setCobrancaCompanies(userId: string, companyIds: string[] | undefined) {
    if (companyIds === undefined) return;
    const cleaned = companyIds.filter((id) => VALID_COBRANCA_COMPANIES.has(id as never));
    const { data: existing } = await this.db
      .from('users')
      .select('settings')
      .eq('id', userId)
      .maybeSingle();
    const prev = (existing?.settings as Record<string, unknown> | null) || {};
    const { error } = await this.db
      .from('users')
      .update({
        settings: {
          ...prev,
          cobranca_company_ids: cleaned,
        },
      })
      .eq('id', userId);
    if (error) {
      // Coluna settings pode ainda não existir — não derruba o fluxo de atribuição
      if (/settings|column/i.test(error.message)) {
        console.warn('[UserService] settings column missing:', error.message);
        return;
      }
      throw new Error(error.message);
    }
  }

  async listEmployees(tenantId: string) {
    const { data: memberRows } = await this.db
      .from('user_tenant_memberships')
      .select('user_id')
      .eq('tenant_id', tenantId);

    const memberIds = [...new Set((memberRows || []).map((r) => r.user_id as string))];

    let query = this.db
      .from('users')
      .select(
        'id, tenant_id, email, name, phone, role, is_active, avatar_url, created_at, last_login_at, settings'
      )
      .not('email', 'like', 'deleted.%')
      .order('created_at', { ascending: false });

    if (memberIds.length) {
      query = query.or(`tenant_id.eq.${tenantId},id.in.(${memberIds.join(',')})`);
    } else {
      query = query.eq('tenant_id', tenantId);
    }

    let users: Array<Record<string, unknown>> = [];
    let { data, error } = await query;
    if (error && /settings/i.test(error.message)) {
      // Fallback sem coluna settings
      let fallback = this.db
        .from('users')
        .select('id, tenant_id, email, name, phone, role, is_active, avatar_url, created_at, last_login_at')
        .not('email', 'like', 'deleted.%')
        .order('created_at', { ascending: false });
      if (memberIds.length) {
        fallback = fallback.or(`tenant_id.eq.${tenantId},id.in.(${memberIds.join(',')})`);
      } else {
        fallback = fallback.eq('tenant_id', tenantId);
      }
      const retry = await fallback;
      if (retry.error) throw new Error(retry.error.message);
      users = (retry.data || []) as Array<Record<string, unknown>>;
      error = null;
    } else if (error) {
      throw new Error(error.message);
    } else {
      users = (data || []) as Array<Record<string, unknown>>;
    }

    const userIds = users.map((u) => String(u.id));
    const assignmentsByUser = new Map<string, string[]>();
    const workspacesByUser = new Map<string, string[]>();

    if (userIds.length) {
      const { data: assignments } = await this.db
        .from('whatsapp_instance_assignments')
        .select('user_id, instance_id')
        .in('user_id', userIds);

      for (const row of assignments || []) {
        const uid = row.user_id as string;
        if (!assignmentsByUser.has(uid)) assignmentsByUser.set(uid, []);
        assignmentsByUser.get(uid)!.push(row.instance_id as string);
      }

      const { data: memberships } = await this.db
        .from('user_tenant_memberships')
        .select('user_id, tenant_id')
        .in('user_id', userIds);

      for (const row of memberships || []) {
        const uid = row.user_id as string;
        if (!workspacesByUser.has(uid)) workspacesByUser.set(uid, []);
        workspacesByUser.get(uid)!.push(row.tenant_id as string);
      }
    }

    return users.map((user) => {
      const { settings, ...rest } = user;
      const id = String(user.id);
      const tenantIdUser = String(user.tenant_id);
      return {
        ...rest,
        id,
        tenant_id: tenantIdUser,
        instance_ids: assignmentsByUser.get(id) || [],
        workspace_ids: workspacesByUser.get(id)?.length
          ? workspacesByUser.get(id)!
          : [tenantIdUser],
        cobranca_company_ids: parseCobrancaCompanyIds(settings),
      };
    });
  }

  private async countActiveAdmins(tenantId: string, excludeUserId?: string) {
    let query = this.db
      .from('users')
      .select('id', { count: 'exact', head: true })
      .eq('tenant_id', tenantId)
      .eq('role', 'admin')
      .eq('is_active', true);

    if (excludeUserId) query = query.neq('id', excludeUserId);

    const { count, error } = await query;
    if (error) throw new Error(error.message);
    return count || 0;
  }

  async createEmployee(
    tenantId: string,
    createdBy: string,
    input: {
      name: string;
      email: string;
      password: string;
      phone?: string;
      role?: UserRole;
      instance_ids?: string[];
      workspace_ids: string[];
      cobranca_company_ids?: string[];
    }
  ) {
    const role = (input.role || 'attendant') as UserRole;
    if (!ALLOWED_ROLES.includes(role)) {
      throw new Error('Cargo inválido');
    }

    const email = input.email.trim().toLowerCase();

    // Login é por e-mail global — não pode duplicar
    const { data: existingGlobal } = await this.db
      .from('users')
      .select('id, tenant_id')
      .eq('email', email)
      .maybeSingle();

    if (existingGlobal) {
      throw new Error('Já existe um usuário com este e-mail. Edite o funcionário existente.');
    }

    const assignable = await workspaceService.listAssignableWorkspaces(tenantId);
    const allowedIds = assignable.map((w) => w.id);
    if (!input.workspace_ids?.length) {
      throw new Error('Selecione ao menos um workspace (Nexus CRM e/ou Nexus 2.0)');
    }

    // Tenant primário: preferir o workspace atual se estiver selecionado
    const primaryTenantId = input.workspace_ids.includes(tenantId)
      ? tenantId
      : input.workspace_ids[0];

    const passwordHash = await bcrypt.hash(input.password, 12);
    const { data: user, error } = await this.db
      .from('users')
      .insert({
        tenant_id: primaryTenantId,
        email,
        password_hash: passwordHash,
        name: input.name.trim(),
        phone: input.phone || null,
        role,
        is_active: true,
      })
      .select('id, tenant_id, email, name, phone, role, is_active, avatar_url, created_at')
      .single();

    if (error || !user) throw new Error(error?.message || 'Erro ao criar usuário');

    const workspaceIds = await workspaceService.setUserWorkspaceMemberships(
      user.id,
      role,
      input.workspace_ids,
      allowedIds
    );

    // Atribuições de WhatsApp só no tenant atual (conexões desta empresa)
    if (role !== 'admin' && input.instance_ids?.length && primaryTenantId === tenantId) {
      await this.setInstanceAssignments(tenantId, user.id, input.instance_ids, createdBy);
    } else if (role !== 'admin' && input.instance_ids?.length && workspaceIds.includes(tenantId)) {
      await this.setInstanceAssignments(tenantId, user.id, input.instance_ids, createdBy);
    }

    await this.setCobrancaCompanies(user.id, input.cobranca_company_ids);

    const instanceIds = role === 'admin' ? [] : await this.listInstanceIdsForUser(user.id);
    return {
      ...user,
      instance_ids: instanceIds,
      workspace_ids: workspaceIds,
      cobranca_company_ids: input.cobranca_company_ids || [],
    };
  }

  async updateEmployee(
    tenantId: string,
    userId: string,
    updatedBy: string,
    input: {
      name?: string;
      phone?: string;
      role?: UserRole;
      is_active?: boolean;
      password?: string;
      instance_ids?: string[];
      workspace_ids?: string[];
      cobranca_company_ids?: string[];
    }
  ) {
    const { data: existing } = await this.db
      .from('users')
      .select('id, role, is_active, tenant_id')
      .eq('id', userId)
      .single();

    if (!existing) throw new Error('Usuário não encontrado');

    const membershipIds = await workspaceService.listMembershipTenantIds(userId);
    const canManage =
      existing.tenant_id === tenantId || membershipIds.includes(tenantId);
    if (!canManage) throw new Error('Usuário não encontrado neste workspace');

    const nextRole = (input.role ?? existing.role) as UserRole;
    const nextActive = input.is_active ?? existing.is_active;

    if (!ALLOWED_ROLES.includes(nextRole)) {
      throw new Error('Cargo inválido');
    }

    if (userId === updatedBy && input.is_active === false) {
      throw new Error('Você não pode desativar o próprio usuário');
    }

    if (userId === updatedBy && input.role && input.role !== 'admin') {
      throw new Error('Você não pode remover o próprio cargo de administrador');
    }

    const losingAdmin =
      existing.role === 'admin' && existing.is_active && (nextRole !== 'admin' || nextActive === false);

    if (losingAdmin) {
      const otherAdmins = await this.countActiveAdmins(tenantId, userId);
      if (otherAdmins < 1) {
        throw new Error('É necessário manter pelo menos um administrador ativo');
      }
    }

    const payload: Record<string, unknown> = {};
    if (input.name !== undefined) payload.name = input.name.trim();
    if (input.phone !== undefined) payload.phone = input.phone || null;
    if (input.is_active !== undefined) payload.is_active = input.is_active;
    if (input.role !== undefined) payload.role = input.role;
    if (input.password) {
      payload.password_hash = await bcrypt.hash(input.password, 12);
    }

    if (Object.keys(payload).length) {
      const { error } = await this.db.from('users').update(payload).eq('id', userId);
      if (error) throw new Error(error.message);
    }

    let workspaceIds: string[] | undefined;
    if (input.workspace_ids !== undefined) {
      const assignable = await workspaceService.listAssignableWorkspaces(tenantId);
      const allowedIds = assignable.map((w) => w.id);
      workspaceIds = await workspaceService.setUserWorkspaceMemberships(
        userId,
        nextRole,
        input.workspace_ids,
        allowedIds
      );
    }

    if (nextRole === 'admin') {
      await this.db.from('whatsapp_instance_assignments').delete().eq('user_id', userId);
    } else if (input.instance_ids !== undefined) {
      await this.setInstanceAssignments(tenantId, userId, input.instance_ids, updatedBy);
    }

    if (input.cobranca_company_ids !== undefined) {
      await this.setCobrancaCompanies(userId, input.cobranca_company_ids);
    }

    const { data: user } = await this.db
      .from('users')
      .select(
        'id, tenant_id, email, name, phone, role, is_active, avatar_url, created_at, last_login_at, settings'
      )
      .eq('id', userId)
      .single();

    const instanceIds = nextRole === 'admin' ? [] : await this.listInstanceIdsForUser(userId);
    const finalWorkspaces =
      workspaceIds || (await workspaceService.listMembershipTenantIds(userId));
    const { settings, ...rest } = (user || {}) as Record<string, unknown>;
    return {
      ...rest,
      instance_ids: instanceIds,
      workspace_ids: finalWorkspaces.length ? finalWorkspaces : [tenantId],
      cobranca_company_ids: parseCobrancaCompanyIds(settings),
    };
  }

  async deleteEmployee(tenantId: string, userId: string, deletedBy: string) {
    if (userId === deletedBy) {
      throw new Error('Você não pode excluir o próprio usuário');
    }

    const { data: existing } = await this.db
      .from('users')
      .select('id, role, is_active, tenant_id, name, email')
      .eq('id', userId)
      .single();

    if (!existing) throw new Error('Usuário não encontrado');

    const membershipIds = await workspaceService.listMembershipTenantIds(userId);
    const canManage =
      existing.tenant_id === tenantId || membershipIds.includes(tenantId);
    if (!canManage) throw new Error('Usuário não encontrado neste workspace');

    if (existing.role === 'admin' && existing.is_active) {
      const otherAdmins = await this.countActiveAdmins(tenantId, userId);
      if (otherAdmins < 1) {
        throw new Error('É necessário manter pelo menos um administrador ativo');
      }
    }

    await this.db.from('whatsapp_instance_assignments').delete().eq('user_id', userId);
    await this.db.from('user_tenant_memberships').delete().eq('user_id', userId);

    const { error } = await this.db.from('users').delete().eq('id', userId);
    if (error) {
      // Histórico (mensagens, leads etc.) pode impedir DELETE — libera o e-mail e remove o login
      const stamp = Date.now();
      const { error: softError } = await this.db
        .from('users')
        .update({
          is_active: false,
          email: `deleted.${stamp}.${existing.email}`,
          name: `${String(existing.name || 'Usuário').trim()} (excluído)`,
          password_hash: await bcrypt.hash(`deleted-${userId}-${stamp}`, 12),
        })
        .eq('id', userId);
      if (softError) throw new Error(softError.message || error.message);
    }

    return { id: userId, deleted: true };
  }

  async setInstanceAssignments(
    tenantId: string,
    userId: string,
    instanceIds: string[],
    assignedBy: string
  ) {
    const { data: user } = await this.db
      .from('users')
      .select('id, role')
      .eq('id', userId)
      .single();
    if (!user) throw new Error('Usuário não encontrado');
    if (user.role === 'admin') {
      await this.db.from('whatsapp_instance_assignments').delete().eq('user_id', userId);
      return [];
    }

    const uniqueIds = [...new Set(instanceIds.filter(Boolean))];
    if (uniqueIds.length) {
      const { data: instances, error } = await this.db
        .from('whatsapp_instances')
        .select('id')
        .eq('tenant_id', tenantId)
        .in('id', uniqueIds);

      if (error) throw new Error(error.message);
      if ((instances || []).length !== uniqueIds.length) {
        throw new Error('Uma ou mais conexões não pertencem a esta empresa');
      }
    }

    await this.db.from('whatsapp_instance_assignments').delete().eq('user_id', userId);

    if (uniqueIds.length) {
      const { error } = await this.db.from('whatsapp_instance_assignments').insert(
        uniqueIds.map((instance_id) => ({
          instance_id,
          user_id: userId,
          assigned_by: assignedBy,
        }))
      );
      if (error) throw new Error(error.message);
    }

    return uniqueIds;
  }

  async listInstanceIdsForUser(userId: string): Promise<string[]> {
    const { data, error } = await this.db
      .from('whatsapp_instance_assignments')
      .select('instance_id')
      .eq('user_id', userId);

    if (error) throw new Error(error.message);
    return (data || []).map((row) => row.instance_id as string);
  }

  async listAssigneeIdsForInstance(instanceId: string): Promise<string[]> {
    const { data, error } = await this.db
      .from('whatsapp_instance_assignments')
      .select('user_id')
      .eq('instance_id', instanceId);

    if (error) throw new Error(error.message);
    return (data || []).map((row) => row.user_id as string);
  }
}

export const userService = new UserService();
