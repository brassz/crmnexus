import { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Megaphone,
  Send,
  Plus,
  RefreshCw,
  CheckCircle2,
  Clock,
  XCircle,
  Loader2,
  Wifi,
  FileText,
  Users,
} from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { cn, formatDate, formatPhone } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

interface Lead {
  id: string;
  title: string;
  clients?: { name?: string; whatsapp?: string; phone?: string } | null;
}

interface WhatsAppInstance {
  id: string;
  name: string;
  phone_number?: string;
  status: string;
}

interface MessageTemplate {
  id: string;
  name: string;
  content: string;
}

interface CampaignStats {
  total_disparos: number;
  total_enviadas: number;
  total_falhas: number;
  total_contatos: number;
  em_andamento: number;
}

interface QueueItem {
  id: string;
  phone: string;
  contact_name?: string;
  status: string;
  sent_at?: string;
  error_message?: string;
  campaigns?: { id: string; name: string; status: string };
  leads?: { title?: string };
}

interface Campaign {
  id: string;
  name: string;
  status: string;
  total_contacts: number;
  sent_count: number;
  failed_count: number;
  created_at: string;
  whatsapp_instances?: { name?: string; status?: string };
  message_templates?: { name?: string };
}

const STATUS_LABEL: Record<string, string> = {
  pending: 'Na fila',
  sending: 'Enviando',
  sent: 'Enviado',
  delivered: 'Entregue',
  failed: 'Falhou',
  running: 'Em andamento',
  completed: 'Concluído',
  draft: 'Rascunho',
  canceled: 'Cancelado',
};

function StatusBadge({ status }: { status: string }) {
  const styles: Record<string, string> = {
    pending: 'bg-amber-500/10 text-amber-700 dark:text-amber-400',
    sending: 'bg-blue-500/10 text-blue-700 dark:text-blue-400',
    sent: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
    delivered: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
    failed: 'bg-red-500/10 text-red-700 dark:text-red-400',
    running: 'bg-blue-500/10 text-blue-700 dark:text-blue-400',
    completed: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
  };

  return (
    <span className={cn('inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium', styles[status] || 'bg-muted text-muted-foreground')}>
      {STATUS_LABEL[status] || status}
    </span>
  );
}

export function DisparosPage() {
  const queryClient = useQueryClient();
  const [selectedLeads, setSelectedLeads] = useState<string[]>([]);
  const [instanceId, setInstanceId] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [showTemplateForm, setShowTemplateForm] = useState(false);
  const [templateForm, setTemplateForm] = useState({ name: '', content: '' });
  const [leadSearch, setLeadSearch] = useState('');

  const { data: stats, isLoading: loadingStats } = useQuery({
    queryKey: ['campaign-stats'],
    queryFn: () => api.get('/campaigns/stats').then((r) => r.data.data as CampaignStats),
    refetchInterval: 5000,
  });

  const { data: leadsData, isLoading: loadingLeads } = useQuery({
    queryKey: ['leads-disparos'],
    queryFn: () => api.get('/leads', { params: { limit: 200 } }).then((r) => r.data.data),
  });

  const leads: Lead[] = leadsData?.data || [];

  const { data: instances = [], isLoading: loadingInstances } = useQuery({
    queryKey: ['whatsapp-instances'],
    queryFn: () => api.get('/whatsapp/instances').then((r) => r.data.data as WhatsAppInstance[]),
  });

  const { data: templates = [], isLoading: loadingTemplates } = useQuery({
    queryKey: ['message-templates'],
    queryFn: () => api.get('/campaigns/templates').then((r) => r.data.data as MessageTemplate[]),
  });

  const { data: queue = [], isLoading: loadingQueue, refetch: refetchQueue } = useQuery({
    queryKey: ['campaign-queue'],
    queryFn: () => api.get('/campaigns/queue').then((r) => r.data.data as QueueItem[]),
    refetchInterval: 4000,
  });

  const { data: campaigns = [] } = useQuery({
    queryKey: ['campaigns'],
    queryFn: () => api.get('/campaigns').then((r) => r.data.data as Campaign[]),
    refetchInterval: 5000,
  });

  const connectedInstances = instances.filter((i) => i.status === 'connected');

  const filteredLeads = useMemo(() => {
    const q = leadSearch.trim().toLowerCase();
    if (!q) return leads;
    return leads.filter((lead) => {
      const name = lead.clients?.name || '';
      const phone = lead.clients?.whatsapp || lead.clients?.phone || '';
      return (
        lead.title.toLowerCase().includes(q) ||
        name.toLowerCase().includes(q) ||
        phone.includes(q)
      );
    });
  }, [leads, leadSearch]);

  const selectableLeads = filteredLeads.filter((l) => {
    const phone = (l.clients?.whatsapp || l.clients?.phone || '').replace(/\D/g, '');
    return phone.length >= 10;
  });

  const createTemplateMutation = useMutation({
    mutationFn: (payload: { name: string; content: string }) =>
      api.post('/campaigns/templates', payload),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['message-templates'] });
      setTemplateId(res.data.data.id);
      setShowTemplateForm(false);
      setTemplateForm({ name: '', content: '' });
      toast.success('Template criado!');
    },
    onError: (err: { response?: { data?: { error?: string } } }) =>
      toast.error(err.response?.data?.error || 'Erro ao criar template'),
  });

  const sendMutation = useMutation({
    mutationFn: () =>
      api.post('/campaigns', {
        instance_id: instanceId,
        template_id: templateId,
        lead_ids: selectedLeads,
      }),
    onSuccess: (res) => {
      const queued = res.data.data.queued as number;
      const skipped = (res.data.data.skipped as string[]) || [];
      queryClient.invalidateQueries({ queryKey: ['campaign-queue'] });
      queryClient.invalidateQueries({ queryKey: ['campaigns'] });
      queryClient.invalidateQueries({ queryKey: ['campaign-stats'] });
      setSelectedLeads([]);
      toast.success(`${queued} mensagem(ns) enfileirada(s)`);
      if (skipped.length) {
        toast.message(`Sem WhatsApp: ${skipped.slice(0, 3).join(', ')}${skipped.length > 3 ? '…' : ''}`);
      }
    },
    onError: (err: { response?: { data?: { error?: string } } }) =>
      toast.error(err.response?.data?.error || 'Erro ao disparar'),
  });

  const toggleLead = (id: string) => {
    setSelectedLeads((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const toggleAllVisible = () => {
    const ids = selectableLeads.map((l) => l.id);
    const allSelected = ids.length > 0 && ids.every((id) => selectedLeads.includes(id));
    if (allSelected) {
      setSelectedLeads((prev) => prev.filter((id) => !ids.includes(id)));
    } else {
      setSelectedLeads((prev) => Array.from(new Set([...prev, ...ids])));
    }
  };

  const canSend =
    selectedLeads.length > 0 &&
    !!instanceId &&
    !!templateId &&
    !sendMutation.isPending;

  const selectedTemplate = templates.find((t) => t.id === templateId);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Disparos</h1>
          <p className="text-muted-foreground">
            Selecione leads, conexão e template para enviar mensagens em massa
          </p>
        </div>
        <Button
          variant="outline"
          size="icon"
          title="Atualizar"
          onClick={() => {
            queryClient.invalidateQueries({ queryKey: ['campaign-queue'] });
            queryClient.invalidateQueries({ queryKey: ['campaign-stats'] });
            queryClient.invalidateQueries({ queryKey: ['campaigns'] });
            refetchQueue();
          }}
        >
          <RefreshCw className={cn('h-4 w-4', loadingQueue && 'animate-spin')} />
        </Button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="p-4 flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Send className="h-5 w-5" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Mensagens disparadas</p>
              <p className="text-2xl font-bold tracking-tight">
                {loadingStats ? '—' : stats?.total_enviadas ?? 0}
              </p>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-amber-500/10 text-amber-600">
              <Clock className="h-5 w-5" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Em andamento</p>
              <p className="text-2xl font-bold tracking-tight">
                {loadingStats ? '—' : stats?.em_andamento ?? 0}
              </p>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-600">
              <Megaphone className="h-5 w-5" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Disparos criados</p>
              <p className="text-2xl font-bold tracking-tight">
                {loadingStats ? '—' : stats?.total_disparos ?? 0}
              </p>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-red-500/10 text-red-600">
              <XCircle className="h-5 w-5" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Falhas</p>
              <p className="text-2xl font-bold tracking-tight">
                {loadingStats ? '—' : stats?.total_falhas ?? 0}
              </p>
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-lg flex items-center gap-2">
                <Users className="h-5 w-5 text-muted-foreground" />
                Leads
              </CardTitle>
              <Button variant="outline" size="sm" onClick={toggleAllVisible} disabled={!selectableLeads.length}>
                {selectableLeads.length && selectableLeads.every((l) => selectedLeads.includes(l.id))
                  ? 'Limpar seleção'
                  : 'Selecionar todos'}
              </Button>
            </div>
            <p className="text-sm text-muted-foreground">
              {selectedLeads.length} selecionado(s) · só leads com WhatsApp aparecem marcáveis
            </p>
          </CardHeader>
          <CardContent className="space-y-3">
            <Input
              placeholder="Buscar por título, nome ou telefone…"
              value={leadSearch}
              onChange={(e) => setLeadSearch(e.target.value)}
            />
            <div className="max-h-72 overflow-y-auto rounded-lg border divide-y">
              {loadingLeads ? (
                <p className="p-4 text-sm text-muted-foreground text-center">Carregando leads…</p>
              ) : filteredLeads.length === 0 ? (
                <p className="p-4 text-sm text-muted-foreground text-center">Nenhum lead encontrado</p>
              ) : (
                filteredLeads.map((lead) => {
                  const phone = lead.clients?.whatsapp || lead.clients?.phone || '';
                  const digits = phone.replace(/\D/g, '');
                  const hasPhone = digits.length >= 10;
                  const checked = selectedLeads.includes(lead.id);

                  return (
                    <label
                      key={lead.id}
                      className={cn(
                        'flex items-start gap-3 p-3 cursor-pointer transition-colors',
                        hasPhone ? 'hover:bg-muted/50' : 'opacity-50 cursor-not-allowed',
                        checked && 'bg-primary/5'
                      )}
                    >
                      <input
                        type="checkbox"
                        className="mt-1 h-4 w-4 accent-primary"
                        checked={checked}
                        disabled={!hasPhone}
                        onChange={() => toggleLead(lead.id)}
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium truncate">{lead.title}</p>
                        <p className="text-xs text-muted-foreground truncate">
                          {lead.clients?.name || 'Sem cliente'}
                          {hasPhone ? ` · ${formatPhone(digits)}` : ' · sem WhatsApp'}
                        </p>
                      </div>
                    </label>
                  );
                })
              )}
            </div>
          </CardContent>
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-lg flex items-center gap-2">
                <Wifi className="h-5 w-5 text-muted-foreground" />
                Conexão
              </CardTitle>
            </CardHeader>
            <CardContent>
              {loadingInstances ? (
                <p className="text-sm text-muted-foreground">Carregando conexões…</p>
              ) : connectedInstances.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Nenhuma conexão WhatsApp conectada. Conecte em WhatsApp antes de disparar.
                </p>
              ) : (
                <div className="space-y-2">
                  {connectedInstances.map((inst) => (
                    <label
                      key={inst.id}
                      className={cn(
                        'flex items-center gap-3 rounded-lg border p-3 cursor-pointer transition-colors hover:bg-muted/50',
                        instanceId === inst.id && 'border-primary bg-primary/5'
                      )}
                    >
                      <input
                        type="radio"
                        name="instance"
                        className="accent-primary"
                        checked={instanceId === inst.id}
                        onChange={() => setInstanceId(inst.id)}
                      />
                      <div>
                        <p className="text-sm font-medium">{inst.name}</p>
                        <p className="text-xs text-muted-foreground">
                          {inst.phone_number ? formatPhone(inst.phone_number) : 'Conectada'}
                        </p>
                      </div>
                    </label>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="text-lg flex items-center gap-2">
                  <FileText className="h-5 w-5 text-muted-foreground" />
                  Template
                </CardTitle>
                <Button variant="outline" size="sm" onClick={() => setShowTemplateForm((v) => !v)}>
                  <Plus className="h-4 w-4" />
                  Novo
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              {showTemplateForm && (
                <form
                  className="space-y-3 rounded-lg border p-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    createTemplateMutation.mutate(templateForm);
                  }}
                >
                  <div className="space-y-2">
                    <Label>Nome</Label>
                    <Input
                      value={templateForm.name}
                      onChange={(e) => setTemplateForm({ ...templateForm, name: e.target.value })}
                      required
                      placeholder="Boas-vindas"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Mensagem</Label>
                    <textarea
                      className="flex min-h-[100px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      value={templateForm.content}
                      onChange={(e) => setTemplateForm({ ...templateForm, content: e.target.value })}
                      required
                      placeholder={'Olá {nome}! Tudo bem?'}
                    />
                    <p className="text-xs text-muted-foreground">
                      Use {'{nome}'} para o nome do contato
                    </p>
                  </div>
                  <Button type="submit" disabled={createTemplateMutation.isPending}>
                    {createTemplateMutation.isPending ? 'Salvando…' : 'Salvar template'}
                  </Button>
                </form>
              )}

              {loadingTemplates ? (
                <p className="text-sm text-muted-foreground">Carregando templates…</p>
              ) : templates.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Nenhum template. Crie um para começar.
                </p>
              ) : (
                <div className="space-y-2 max-h-48 overflow-y-auto">
                  {templates.map((tpl) => (
                    <label
                      key={tpl.id}
                      className={cn(
                        'block rounded-lg border p-3 cursor-pointer transition-colors hover:bg-muted/50',
                        templateId === tpl.id && 'border-primary bg-primary/5'
                      )}
                    >
                      <div className="flex items-start gap-3">
                        <input
                          type="radio"
                          name="template"
                          className="mt-1 accent-primary"
                          checked={templateId === tpl.id}
                          onChange={() => setTemplateId(tpl.id)}
                        />
                        <div className="min-w-0">
                          <p className="text-sm font-medium">{tpl.name}</p>
                          <p className="text-xs text-muted-foreground whitespace-pre-wrap line-clamp-3">
                            {tpl.content}
                          </p>
                        </div>
                      </div>
                    </label>
                  ))}
                </div>
              )}

              {selectedTemplate && (
                <div className="rounded-lg bg-muted/50 p-3">
                  <p className="text-xs font-medium text-muted-foreground mb-1">Prévia</p>
                  <pre className="text-sm whitespace-pre-wrap font-sans">
                    {selectedTemplate.content.replace(/\{nome\}|\{name\}/gi, 'Maria')}
                  </pre>
                </div>
              )}
            </CardContent>
          </Card>

          <Button
            className="w-full"
            size="lg"
            disabled={!canSend}
            onClick={() => sendMutation.mutate()}
          >
            {sendMutation.isPending ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Enfileirando…
              </>
            ) : (
              <>
                <Send className="h-4 w-4" />
                Enviar para {selectedLeads.length || 0} lead(s)
              </>
            )}
          </Button>
        </div>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-lg flex items-center gap-2">
            <Clock className="h-5 w-5 text-muted-foreground" />
            Fila de envios
          </CardTitle>
          <p className="text-sm text-muted-foreground">
            Acompanhe o status de cada mensagem na fila
          </p>
        </CardHeader>
        <CardContent>
          {loadingQueue && queue.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-8">Carregando fila…</p>
          ) : queue.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-8">
              Nenhum envio na fila ainda
            </p>
          ) : (
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left">
                  <tr>
                    <th className="px-3 py-2 font-medium">Contato</th>
                    <th className="px-3 py-2 font-medium">Disparo</th>
                    <th className="px-3 py-2 font-medium">Status</th>
                    <th className="px-3 py-2 font-medium">Quando</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {queue.map((item) => (
                    <tr key={item.id} className="hover:bg-muted/30">
                      <td className="px-3 py-2">
                        <p className="font-medium truncate max-w-[200px]">
                          {item.contact_name || item.leads?.title || '—'}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {formatPhone(item.phone)}
                        </p>
                        {item.error_message && (
                          <p className="text-xs text-red-600 mt-0.5 line-clamp-1">
                            {item.error_message}
                          </p>
                        )}
                      </td>
                      <td className="px-3 py-2 text-muted-foreground truncate max-w-[180px]">
                        {item.campaigns?.name || '—'}
                      </td>
                      <td className="px-3 py-2">
                        <StatusBadge status={item.status} />
                      </td>
                      <td className="px-3 py-2 text-muted-foreground whitespace-nowrap">
                        {item.sent_at ? formatDate(item.sent_at) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {campaigns.length > 0 && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-lg flex items-center gap-2">
              <CheckCircle2 className="h-5 w-5 text-muted-foreground" />
              Histórico de disparos
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {campaigns.slice(0, 10).map((c) => (
                <div
                  key={c.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate">{c.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {c.whatsapp_instances?.name || 'Conexão'}
                      {c.message_templates?.name ? ` · ${c.message_templates.name}` : ''}
                      {' · '}
                      {formatDate(c.created_at)}
                    </p>
                  </div>
                  <div className="flex items-center gap-3 text-sm">
                    <StatusBadge status={c.status} />
                    <span className="text-muted-foreground">
                      {c.sent_count}/{c.total_contacts} enviadas
                      {c.failed_count ? ` · ${c.failed_count} falhas` : ''}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
