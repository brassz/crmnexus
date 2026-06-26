import { getSupabaseAdmin } from '../../infrastructure/database/supabase.js';
import type { Client, PaginatedResponse } from '../../shared/types/index.js';
import type { ClientInput } from '../../shared/schemas/index.js';
import type { JwtPayload } from '../../shared/types/index.js';

export class ClientService {
  private db = getSupabaseAdmin();

  async list(
    tenantId: string,
    user: JwtPayload,
    params: { page: number; limit: number; search?: string; sortBy?: string; sortOrder?: string }
  ): Promise<PaginatedResponse<Client>> {
    const { page, limit, search, sortBy = 'created_at', sortOrder = 'desc' } = params;
    const offset = (page - 1) * limit;

    let query = this.db.from('clients').select('*, client_tags(tag_id, tags(*))', { count: 'exact' }).eq('tenant_id', tenantId);

    if (user.role === 'attendant') {
      query = query.eq('assigned_to', user.userId);
    }

    if (search) {
      query = query.or(`name.ilike.%${search}%,email.ilike.%${search}%,whatsapp.ilike.%${search}%,company.ilike.%${search}%`);
    }

    query = query.order(sortBy, { ascending: sortOrder === 'asc' }).range(offset, offset + limit - 1);

    const { data, count, error } = await query;
    if (error) throw new Error(error.message);

    return {
      data: data || [],
      total: count || 0,
      page,
      limit,
      totalPages: Math.ceil((count || 0) / limit),
    };
  }

  async getById(tenantId: string, id: string) {
    const { data, error } = await this.db
      .from('clients')
      .select('*, client_tags(tag_id, tags(*)), client_documents(*)')
      .eq('tenant_id', tenantId)
      .eq('id', id)
      .single();

    if (error || !data) throw new Error('Cliente não encontrado');
    return data;
  }

  async create(tenantId: string, input: ClientInput) {
    const { tag_ids, ...clientData } = input;

    const { data, error } = await this.db
      .from('clients')
      .insert({ ...clientData, tenant_id: tenantId })
      .select()
      .single();

    if (error) throw new Error(error.message);

    if (tag_ids?.length && data) {
      await this.db.from('client_tags').insert(tag_ids.map((tag_id) => ({ client_id: data.id, tag_id })));
    }

    return data;
  }

  async update(tenantId: string, id: string, input: Partial<ClientInput>) {
    const { tag_ids, ...clientData } = input;

    const { data, error } = await this.db
      .from('clients')
      .update(clientData)
      .eq('tenant_id', tenantId)
      .eq('id', id)
      .select()
      .single();

    if (error) throw new Error(error.message);

    if (tag_ids !== undefined) {
      await this.db.from('client_tags').delete().eq('client_id', id);
      if (tag_ids.length) {
        await this.db.from('client_tags').insert(tag_ids.map((tag_id) => ({ client_id: id, tag_id })));
      }
    }

    return data;
  }

  async delete(tenantId: string, id: string) {
    const { error } = await this.db.from('clients').delete().eq('tenant_id', tenantId).eq('id', id);
    if (error) throw new Error(error.message);
    return { message: 'Cliente excluído' };
  }
}
