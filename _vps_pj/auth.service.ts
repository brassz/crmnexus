import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { v4 as uuidv4 } from 'uuid';
import { config } from '../../config/index.js';
import { getSupabaseAdmin } from '../../infrastructure/database/supabase.js';
import type { JwtPayload, User, Tenant } from '../../shared/types/index.js';
import type { RegisterInput, LoginInput } from '../../shared/schemas/index.js';
import { DEFAULT_PIPELINE_STAGES } from '../../shared/constants/pipeline-stages.js';
import { workspaceService } from './workspace.service.js';
import { serializeTenantForClient } from '../../shared/utils/tenant-client.js';

export class AuthService {
  private db = getSupabaseAdmin();

  async register(input: RegisterInput) {
    const slug = input.companyName
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');

    const existingSlug = await this.db.from('tenants').select('id').eq('slug', slug).single();
    if (existingSlug.data) {
      throw new Error('Empresa já cadastrada');
    }

    const { data: trialPlan } = await this.db
      .from('subscription_plans')
      .select('id')
      .eq('name', 'trial')
      .single();

    const { data: tenant, error: tenantError } = await this.db
      .from('tenants')
      .insert({
        name: input.companyName,
        slug,
        email: input.email,
        phone: input.phone,
      })
      .select()
      .single();

    if (tenantError || !tenant) {
      throw new Error('Erro ao criar empresa: ' + tenantError?.message);
    }

    if (trialPlan) {
      const trialEnd = new Date();
      trialEnd.setDate(trialEnd.getDate() + 14);

      await this.db.from('tenant_subscriptions').insert({
        tenant_id: tenant.id,
        plan_id: trialPlan.id,
        status: 'trialing',
        trial_ends_at: trialEnd.toISOString(),
        current_period_start: new Date().toISOString(),
        current_period_end: trialEnd.toISOString(),
      });
    }

    const { data: defaultPipeline } = await this.db
      .from('pipelines')
      .insert({ tenant_id: tenant.id, name: 'Pipeline Principal', is_default: true })
      .select()
      .single();

    if (defaultPipeline) {
      await this.db.from('pipeline_stages').insert(
        DEFAULT_PIPELINE_STAGES.map((stage) => ({ ...stage, pipeline_id: defaultPipeline.id }))
      );
    }

    const passwordHash = await bcrypt.hash(input.password, 12);

    const email = input.email.trim().toLowerCase();
    const { data: user, error: userError } = await this.db
      .from('users')
      .insert({
        tenant_id: tenant.id,
        email,
        password_hash: passwordHash,
        name: input.name,
        phone: input.phone,
        role: 'admin',
      })
      .select()
      .single();

    if (userError || !user) {
      throw new Error('Erro ao criar usuário: ' + userError?.message);
    }

    const tokens = this.generateTokens(user, tenant);
    return { user: this.sanitizeUser(user), tenant: serializeTenantForClient(tenant), ...tokens };
  }

  async login(input: LoginInput, ip?: string) {
    const email = input.email.trim().toLowerCase();
    // Pode haver o mesmo e-mail em mais de um tenant (legado). Não usar .single().
    const { data: rows, error } = await this.db
      .from('users')
      .select('*, tenants!users_tenant_id_fkey(*)')
      .ilike('email', email.replace(/%/g, '\\%').replace(/_/g, '\\_'))
      .eq('is_active', true);

    if (error || !rows?.length) {
      throw new Error('Credenciais inválidas');
    }

    const candidates = rows.filter(
      (row) => String(row.email || '').trim().toLowerCase() === email
    );
    if (!candidates.length) {
      throw new Error('Credenciais inválidas');
    }

    const matched: typeof candidates = [];
    for (const candidate of candidates) {
      const valid = await bcrypt.compare(input.password, candidate.password_hash);
      if (valid) matched.push(candidate);
    }
    if (!matched.length) {
      throw new Error('Credenciais inválidas');
    }

    // Se a senha bate em mais de um registro, prefere o de login mais recente
    matched.sort((a, b) => {
      const ta = a.last_login_at ? Date.parse(String(a.last_login_at)) : 0;
      const tb = b.last_login_at ? Date.parse(String(b.last_login_at)) : 0;
      return tb - ta;
    });
    const user = matched[0];

    const tenant = user.tenants as Tenant;
    if (!tenant?.is_active) {
      throw new Error('Empresa desativada');
    }

    const refreshToken = uuidv4();
    await this.db
      .from('users')
      .update({ last_login_at: new Date().toISOString(), last_login_ip: ip, refresh_token: refreshToken })
      .eq('id', user.id);

    const tokens = this.generateTokens(user, tenant, refreshToken);
    const workspaces = await workspaceService.listWorkspaces(user.id, tenant.id);
    return {
      user: this.sanitizeUser(user),
      tenant: serializeTenantForClient(tenant),
      workspaces,
      ...tokens,
    };
  }

  async refreshToken(token: string) {
    let tokenId: string;
    try {
      const decoded = jwt.verify(token, config.jwt.refreshSecret) as JwtPayload & { tokenId?: string };
      if (!decoded.tokenId) throw new Error('Token inválido');
      tokenId = decoded.tokenId;
    } catch {
      throw new Error('Token inválido');
    }

    const { data: user } = await this.db
      .from('users')
      .select('*, tenants!users_tenant_id_fkey(*)')
      .eq('refresh_token', tokenId)
      .eq('is_active', true)
      .single();

    if (!user) throw new Error('Token inválido');

    const tenant = user.tenants as Tenant;
    const newRefreshToken = uuidv4();

    await this.db.from('users').update({ refresh_token: newRefreshToken }).eq('id', user.id);

    const workspaces = await workspaceService.listWorkspaces(user.id, tenant.id);
    return {
      ...this.generateTokens(user, tenant, newRefreshToken),
      workspaces,
      tenant: serializeTenantForClient(tenant),
    };
  }

  async switchWorkspace(userId: string, tenantId: string) {
    const { data: user } = await this.db
      .from('users')
      .select('*, tenants!users_tenant_id_fkey(*)')
      .eq('id', userId)
      .eq('is_active', true)
      .single();

    if (!user) throw new Error('Usuário não encontrado');

    await workspaceService.assertWorkspaceAccess(userId, tenantId);
    const tenant = await workspaceService.getTenant(tenantId);

    if (!tenant.is_active) throw new Error('Empresa desativada');

    const refreshToken = uuidv4();
    await this.db
      .from('users')
      .update({ tenant_id: tenantId, refresh_token: refreshToken })
      .eq('id', userId);

    const updatedUser = { ...user, tenant_id: tenantId };
    const workspaces = await workspaceService.listWorkspaces(userId, tenantId);
    const tokens = this.generateTokens(updatedUser as User, tenant, refreshToken);

    return {
      user: this.sanitizeUser(updatedUser as User),
      tenant: serializeTenantForClient(tenant),
      workspaces,
      ...tokens,
    };
  }

  async listWorkspaces(userId: string) {
    const { data: user } = await this.db.from('users').select('tenant_id').eq('id', userId).single();
    if (!user) throw new Error('Usuário não encontrado');
    return workspaceService.listWorkspaces(userId, user.tenant_id);
  }

  async forgotPassword(email: string) {
    const { data: user } = await this.db.from('users').select('id, email, name').eq('email', email).single();
    if (!user) return { message: 'Se o email existir, você receberá instruções' };

    const token = uuidv4();
    const expires = new Date();
    expires.setHours(expires.getHours() + 1);

    await this.db
      .from('users')
      .update({ password_reset_token: token, password_reset_expires: expires.toISOString() })
      .eq('id', user.id);

    return { message: 'Se o email existir, você receberá instruções', resetToken: token };
  }

  async resetPassword(token: string, password: string) {
    const { data: user } = await this.db
      .from('users')
      .select('id')
      .eq('password_reset_token', token)
      .gt('password_reset_expires', new Date().toISOString())
      .single();

    if (!user) throw new Error('Token inválido ou expirado');

    const passwordHash = await bcrypt.hash(password, 12);
    await this.db
      .from('users')
      .update({ password_hash: passwordHash, password_reset_token: null, password_reset_expires: null })
      .eq('id', user.id);

    return { message: 'Senha alterada com sucesso' };
  }

  async getMe(userId: string) {
    const { data: user } = await this.db
      .from('users')
      .select('*, tenants!users_tenant_id_fkey(*)')
      .eq('id', userId)
      .single();

    if (!user) throw new Error('Usuário não encontrado');
    const tenant = user.tenants as Tenant;
    return { user: this.sanitizeUser(user), tenant: serializeTenantForClient(tenant) };
  }

  private generateTokens(user: User, tenant: Tenant, refreshToken?: string) {
    const payload: JwtPayload = {
      userId: user.id,
      tenantId: tenant.id,
      email: user.email,
      role: user.role,
      name: user.name,
    };

    const accessToken = jwt.sign(payload, config.jwt.secret, { expiresIn: config.jwt.expiresIn } as jwt.SignOptions);
    const refresh = refreshToken || uuidv4();
    const refreshTokenJwt = jwt.sign({ ...payload, tokenId: refresh }, config.jwt.refreshSecret, {
      expiresIn: config.jwt.refreshExpiresIn,
    } as jwt.SignOptions);

    return { accessToken, refreshToken: refreshTokenJwt };
  }

  private sanitizeUser(user: User & { password_hash?: string; refresh_token?: string }) {
    const { password_hash, refresh_token, ...safe } = user;
    return safe;
  }
}
