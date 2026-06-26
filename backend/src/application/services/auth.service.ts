import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { v4 as uuidv4 } from 'uuid';
import { config } from '../../config/index.js';
import { getSupabaseAdmin } from '../../infrastructure/database/supabase.js';
import type { JwtPayload, User, Tenant } from '../../shared/types/index.js';
import type { RegisterInput, LoginInput } from '../../shared/schemas/index.js';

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
      const stages = [
        { stage: 'new', name: 'Novo', sort_order: 0, color: '#3b82f6' },
        { stage: 'contact', name: 'Contato', sort_order: 1, color: '#8b5cf6' },
        { stage: 'negotiation', name: 'Negociação', sort_order: 2, color: '#f59e0b' },
        { stage: 'documentation', name: 'Documentação', sort_order: 3, color: '#06b6d4' },
        { stage: 'approved', name: 'Aprovado', sort_order: 4, color: '#22c55e' },
        { stage: 'rejected', name: 'Reprovado', sort_order: 5, color: '#ef4444' },
        { stage: 'canceled', name: 'Cancelado', sort_order: 6, color: '#6b7280' },
        { stage: 'lost', name: 'Perdido', sort_order: 7, color: '#9ca3af' },
      ];

      await this.db.from('pipeline_stages').insert(
        stages.map((s) => ({ ...s, pipeline_id: defaultPipeline.id }))
      );
    }

    const passwordHash = await bcrypt.hash(input.password, 12);

    const { data: user, error: userError } = await this.db
      .from('users')
      .insert({
        tenant_id: tenant.id,
        email: input.email,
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
    return { user: this.sanitizeUser(user), tenant, ...tokens };
  }

  async login(input: LoginInput, ip?: string) {
    const { data: user, error } = await this.db
      .from('users')
      .select('*, tenants(*)')
      .eq('email', input.email)
      .eq('is_active', true)
      .single();

    if (error || !user) {
      throw new Error('Credenciais inválidas');
    }

    const valid = await bcrypt.compare(input.password, user.password_hash);
    if (!valid) {
      throw new Error('Credenciais inválidas');
    }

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
    return { user: this.sanitizeUser(user), tenant, ...tokens };
  }

  async refreshToken(token: string) {
    const { data: user } = await this.db
      .from('users')
      .select('*, tenants(*)')
      .eq('refresh_token', token)
      .eq('is_active', true)
      .single();

    if (!user) throw new Error('Token inválido');

    const tenant = user.tenants as Tenant;
    const newRefreshToken = uuidv4();

    await this.db.from('users').update({ refresh_token: newRefreshToken }).eq('id', user.id);

    return this.generateTokens(user, tenant, newRefreshToken);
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
      .select('*, tenants(*)')
      .eq('id', userId)
      .single();

    if (!user) throw new Error('Usuário não encontrado');
    return { user: this.sanitizeUser(user), tenant: user.tenants };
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
