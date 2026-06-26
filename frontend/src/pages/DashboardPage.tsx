import { useQuery } from '@tanstack/react-query';
import {
  Users,
  Kanban,
  MessageCircle,
  MessageSquare,
  UserPlus,
  TrendingUp,
  DollarSign,
  CheckCircle,
} from 'lucide-react';
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, BarChart, Bar } from 'recharts';
import { api } from '@/lib/api';
import { formatCurrency } from '@/lib/utils';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

interface DashboardStats {
  total_clients: number;
  total_leads: number;
  open_conversations: number;
  closed_conversations: number;
  messages_sent_today: number;
  messages_received_today: number;
  new_contacts_today: number;
  total_revenue: number;
  conversion_rate?: number;
}

const statCards: Array<{
  key: keyof DashboardStats;
  label: string;
  icon: typeof Users;
  color: string;
  format?: 'currency';
}> = [
  { key: 'total_clients', label: 'Clientes', icon: Users, color: 'text-blue-500' },
  { key: 'total_leads', label: 'Leads Ativos', icon: Kanban, color: 'text-purple-500' },
  { key: 'open_conversations', label: 'Conversas Abertas', icon: MessageCircle, color: 'text-green-500' },
  { key: 'closed_conversations', label: 'Conversas Finalizadas', icon: CheckCircle, color: 'text-gray-500' },
  { key: 'messages_sent_today', label: 'Msgs Enviadas Hoje', icon: MessageSquare, color: 'text-indigo-500' },
  { key: 'messages_received_today', label: 'Msgs Recebidas Hoje', icon: MessageSquare, color: 'text-cyan-500' },
  { key: 'new_contacts_today', label: 'Novos Contatos', icon: UserPlus, color: 'text-orange-500' },
  { key: 'total_revenue', label: 'Valor Vendido', icon: DollarSign, color: 'text-emerald-500', format: 'currency' },
];

export function DashboardPage() {
  const { data: stats, isLoading } = useQuery({
    queryKey: ['dashboard-stats'],
    queryFn: () => api.get('/dashboard/stats').then((r) => r.data.data as DashboardStats),
  });

  const { data: leadsChart } = useQuery({
    queryKey: ['dashboard-leads-chart'],
    queryFn: () => api.get('/dashboard/charts/leads').then((r) => r.data.data),
  });

  const { data: messagesChart } = useQuery({
    queryKey: ['dashboard-messages-chart'],
    queryFn: () => api.get('/dashboard/charts/messages').then((r) => r.data.data),
  });

  const { data: funnelData } = useQuery({
    queryKey: ['dashboard-funnel'],
    queryFn: () => api.get('/dashboard/charts/funnel').then((r) => r.data.data),
  });

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Dashboard</h1>
        <p className="text-muted-foreground">Visão geral do seu negócio</p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {statCards.map((card) => {
          const value = stats?.[card.key as keyof DashboardStats] ?? 0;
          const display = card.format === 'currency' ? formatCurrency(Number(value)) : String(value);
          return (
            <Card key={card.key} className="transition-all duration-200 hover:shadow-md">
              <CardContent className="p-6">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm text-muted-foreground">{card.label}</p>
                    <p className="text-2xl font-bold mt-1">
                      {isLoading ? '...' : display}
                    </p>
                  </div>
                  <div className={`rounded-xl bg-muted p-3 ${card.color}`}>
                    <card.icon className="h-5 w-5" />
                  </div>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {stats?.conversion_rate !== undefined && (
        <Card>
          <CardContent className="p-6 flex items-center gap-4">
            <div className="rounded-xl bg-muted p-3 text-emerald-500">
              <TrendingUp className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm text-muted-foreground">Taxa de Conversão</p>
              <p className="text-2xl font-bold">{stats.conversion_rate}%</p>
            </div>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Leads por Dia</CardTitle>
          </CardHeader>
          <CardContent>
            <ResponsiveContainer width="100%" height={300}>
              <AreaChart data={leadsChart || []}>
                <CartesianGrid strokeDasharray="3 3" className="stroke-border" />
                <XAxis dataKey="date" className="text-xs" />
                <YAxis className="text-xs" />
                <Tooltip />
                <Area type="monotone" dataKey="count" stroke="hsl(264, 70%, 50%)" fill="hsl(264, 70%, 50%)" fillOpacity={0.2} />
              </AreaChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Mensagens por Dia</CardTitle>
          </CardHeader>
          <CardContent>
            <ResponsiveContainer width="100%" height={300}>
              <BarChart data={messagesChart || []}>
                <CartesianGrid strokeDasharray="3 3" className="stroke-border" />
                <XAxis dataKey="date" className="text-xs" />
                <YAxis className="text-xs" />
                <Tooltip />
                <Bar dataKey="sent" fill="hsl(264, 70%, 50%)" name="Enviadas" radius={[4, 4, 0, 0]} />
                <Bar dataKey="received" fill="hsl(180, 70%, 45%)" name="Recebidas" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      </div>

      {funnelData && funnelData.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Funil de Vendas</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {funnelData.map((stage: { stage_name: string; lead_count: number; total_value: number; stage: string }) => {
                const maxCount = Math.max(...funnelData.map((s: { lead_count: number }) => s.lead_count), 1);
                const width = (stage.lead_count / maxCount) * 100;
                return (
                  <div key={stage.stage} className="space-y-1">
                    <div className="flex justify-between text-sm">
                      <span className="font-medium">{stage.stage_name}</span>
                      <span className="text-muted-foreground">
                        {stage.lead_count} leads · {formatCurrency(stage.total_value)}
                      </span>
                    </div>
                    <div className="h-3 rounded-full bg-muted overflow-hidden">
                      <div
                        className="h-full rounded-full bg-primary transition-all duration-500"
                        style={{ width: `${Math.max(width, 2)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
