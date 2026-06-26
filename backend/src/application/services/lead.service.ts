import { getSupabaseAdmin } from '../../infrastructure/database/supabase.js';
import type { JwtPayload, PaginatedResponse } from '../../shared/types/index.js';
import type { LeadInput } from '../../shared/schemas/index.js';

export class LeadService {
  private db = getSupabaseAdmin();

  async listPipelines(tenantId: string) {
    let { data: pipelines } = await this.db
      .from('pipelines')
      .select('*, pipeline_stages(*)')
      .eq('tenant_id', tenantId)
      .order('created_at');

    if (!pipelines?.length) {
      const { data: defaultPipeline } = await this.db
        .from('pipelines')
        .insert({ tenant_id: tenantId, name: 'Pipeline Principal', is_default: true })
        .select()
        .single();

      if (defaultPipeline) {
        const stageDefs = [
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
          stageDefs.map((s) => ({ ...s, pipeline_id: defaultPipeline.id }))
        );
      }

      const result = await this.db
        .from('pipelines')
        .select('*, pipeline_stages(*)')
        .eq('tenant_id', tenantId)
        .order('created_at');
      pipelines = result.data;
    }

    return pipelines || [];
  }

  async list(
    tenantId: string,
    user: JwtPayload,
    params: { page?: number; limit?: number; search?: string; stage_id?: string; pipeline_id?: string }
  ) {
    const { page = 1, limit = 100, search, stage_id, pipeline_id } = params;
    const offset = (page - 1) * limit;

    let query = this.db
      .from('leads')
      .select('*, clients(name, whatsapp), pipeline_stages(name, stage, color)', { count: 'exact' })
      .eq('tenant_id', tenantId)
      .is('won_at', null)
      .is('lost_at', null);

    if (user.role === 'attendant') query = query.eq('assigned_to', user.userId);
    if (stage_id) query = query.eq('stage_id', stage_id);
    if (pipeline_id) query = query.eq('pipeline_id', pipeline_id);
    if (search) query = query.ilike('title', `%${search}%`);

    const { data, count, error } = await query
      .order('updated_at', { ascending: false })
      .range(offset, offset + limit - 1);

    if (error) throw new Error(error.message);
    return { data: data || [], total: count || 0, page, limit, totalPages: Math.ceil((count || 0) / limit) };
  }

  async create(tenantId: string, input: LeadInput) {
    const { data, error } = await this.db
      .from('leads')
      .insert({ ...input, tenant_id: tenantId })
      .select('*, pipeline_stages(name, stage, color)')
      .single();
    if (error) throw new Error(error.message);
    return data;
  }

  async update(tenantId: string, id: string, input: Partial<LeadInput>) {
    const { data, error } = await this.db
      .from('leads')
      .update(input)
      .eq('tenant_id', tenantId)
      .eq('id', id)
      .select('*, pipeline_stages(name, stage, color)')
      .single();
    if (error) throw new Error(error.message);
    return data;
  }

  async moveStage(tenantId: string, id: string, stage_id: string) {
    const updates: Record<string, unknown> = { stage_id };
    const { data: stage } = await this.db.from('pipeline_stages').select('stage').eq('id', stage_id).single();
    if (stage?.stage === 'approved') updates.won_at = new Date().toISOString();
    if (stage?.stage === 'lost' || stage?.stage === 'rejected') updates.lost_at = new Date().toISOString();

    const { data, error } = await this.db
      .from('leads')
      .update(updates)
      .eq('tenant_id', tenantId)
      .eq('id', id)
      .select('*, pipeline_stages(name, stage, color)')
      .single();
    if (error) throw new Error(error.message);
    return data;
  }

  async delete(tenantId: string, id: string) {
    const { error } = await this.db.from('leads').delete().eq('tenant_id', tenantId).eq('id', id);
    if (error) throw new Error(error.message);
    return { message: 'Lead excluído' };
  }
}
