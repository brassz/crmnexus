import { getSupabaseAdmin } from '../../infrastructure/database/supabase.js';
import type { DashboardStats, JwtPayload } from '../../shared/types/index.js';

export class DashboardService {
  private db = getSupabaseAdmin();

  async getStats(tenantId: string): Promise<DashboardStats> {
    const { data } = await this.db
      .from('v_dashboard_stats')
      .select('*')
      .eq('tenant_id', tenantId)
      .single();

    if (data) {
      const totalLeads = data.total_leads || 0;
      const wonLeads = await this.db
        .from('leads')
        .select('id', { count: 'exact', head: true })
        .eq('tenant_id', tenantId)
        .not('won_at', 'is', null);

      const conversionRate = totalLeads > 0 ? ((wonLeads.count || 0) / totalLeads) * 100 : 0;

      return {
        total_clients: data.total_clients || 0,
        total_leads: data.total_leads || 0,
        open_conversations: data.open_conversations || 0,
        closed_conversations: data.closed_conversations || 0,
        messages_sent_today: data.messages_sent_today || 0,
        messages_received_today: data.messages_received_today || 0,
        new_contacts_today: data.new_contacts_today || 0,
        total_revenue: data.total_revenue || 0,
        conversion_rate: Math.round(conversionRate * 100) / 100,
      } as DashboardStats & { conversion_rate: number };
    }

    return {
      total_clients: 0,
      total_leads: 0,
      open_conversations: 0,
      closed_conversations: 0,
      messages_sent_today: 0,
      messages_received_today: 0,
      new_contacts_today: 0,
      total_revenue: 0,
    };
  }

  async getLeadsChart(tenantId: string, days = 30) {
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - days);

    const { data } = await this.db
      .from('leads')
      .select('created_at')
      .eq('tenant_id', tenantId)
      .gte('created_at', startDate.toISOString());

    const grouped: Record<string, number> = {};
    data?.forEach((lead) => {
      const date = new Date(lead.created_at).toISOString().split('T')[0];
      grouped[date] = (grouped[date] || 0) + 1;
    });

    return Object.entries(grouped).map(([date, count]) => ({ date, count }));
  }

  async getMessagesChart(tenantId: string, days = 30) {
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - days);

    const { data } = await this.db
      .from('messages')
      .select('created_at, direction')
      .eq('tenant_id', tenantId)
      .gte('created_at', startDate.toISOString());

    const grouped: Record<string, { sent: number; received: number }> = {};
    data?.forEach((msg) => {
      const date = new Date(msg.created_at).toISOString().split('T')[0];
      if (!grouped[date]) grouped[date] = { sent: 0, received: 0 };
      if (msg.direction === 'outbound') grouped[date].sent++;
      else grouped[date].received++;
    });

    return Object.entries(grouped).map(([date, counts]) => ({ date, ...counts }));
  }

  async getFunnelData(tenantId: string) {
    const { data } = await this.db
      .from('v_lead_conversion')
      .select('*')
      .eq('tenant_id', tenantId);

    return data || [];
  }
}
