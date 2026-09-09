import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Plus,
  RefreshCw,
  Trash2,
  ChevronLeft,
  ChevronRight,
  Search,
  MessageCircle,
  Loader2,
} from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { cn, isLikelyLidOrRawId, formatPhone } from '@/lib/utils';
import {
  LEAD_REGISTRATION_COMPANIES,
  formatCpf,
  type LeadRegistrationCompany,
} from '@/lib/lead-companies';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ClientCompanyIcon } from '@/components/branding/ClientCompanyIcon';
import { ContactNameBadge } from '@/components/whatsapp/ContactNameBadge';
import { LeadRibbonDock, RIBBON_DRAG_TYPE } from '@/components/whatsapp/LeadRibbonDock';
import type { PipelineStage } from '@/components/whatsapp/LeadRibbonDock';

interface Stage {
  id: string;
  name: string;
  stage: string;
  color: string;
  sort_order: number;
}

interface LeadClient {
  name?: string;
  whatsapp?: string;
  cpf?: string;
  cnpj?: string;
  phone?: string;
  company?: string;
  avalista_name?: string | null;
  emergency_contact_name?: string | null;
}

interface Lead {
  id: string;
  title: string;
  stage_id: string;
  clients?: LeadClient;
  pipeline_stages?: { name: string; stage: string; color: string };
}

const LEADS_PER_PAGE = 5;

interface StageColumnProps {
  stage: Stage;
  leads: Lead[];
  loading: boolean;
  page: number;
  onPageChange: (page: number) => void;
  onDrop: (leadId: string) => void;
  getLeadLabel: (lead: Lead) => string;
  onOpenChat: (lead: Lead) => void;
  openingLeadId: string | null;
  onRibbonDrop: (leadId: string, stageId: string) => void;
}

function StageColumn({
  stage,
  leads,
  loading,
  page,
  onPageChange,
  onDrop,
  getLeadLabel,
  onOpenChat,
  openingLeadId,
  onRibbonDrop,
}: StageColumnProps) {
  const totalPages = Math.max(1, Math.ceil(leads.length / LEADS_PER_PAGE));
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * LEADS_PER_PAGE;
  const paginatedLeads = leads.slice(start, start + LEADS_PER_PAGE);

  return (
    <div
      className="min-w-[280px] shrink-0 flex flex-col"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const leadId = e.dataTransfer.getData('leadId');
        if (leadId) onDrop(leadId);
      }}
    >
      <div className="flex items-center gap-2 mb-3">
        <div className="h-3 w-3 rounded-full shrink-0" style={{ backgroundColor: stage.color }} />
        <h3 className="font-semibold text-sm leading-snug">{stage.name}</h3>
        <span className="text-xs text-muted-foreground bg-muted rounded-full px-2 py-0.5">
          {leads.length}
        </span>
      </div>

      <div className="flex flex-col min-h-[360px] rounded-xl bg-muted/50 p-3">
        <div className="flex-1 space-y-3">
          {loading ? (
            <p className="text-xs text-muted-foreground text-center py-4">Carregando...</p>
          ) : leads.length === 0 ? (
            <p className="text-xs text-muted-foreground text-center py-4 opacity-60">
              Arraste leads aqui
            </p>
          ) : (
            paginatedLeads.map((lead) => {
              const phone = lead.clients?.phone || lead.clients?.whatsapp;
              return (
                <LeadCard
                  key={lead.id}
                  lead={lead}
                  stage={stage}
                  label={getLeadLabel(lead)}
                  phone={phone}
                  opening={openingLeadId === lead.id}
                  onOpenChat={onOpenChat}
                  onRibbonDrop={onRibbonDrop}
                />
              );
            })
          )}
        </div>

        {!loading && leads.length > LEADS_PER_PAGE && (
          <div className="mt-3 flex items-center justify-between gap-2 border-t border-border/60 pt-3">
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="h-8 w-8 shrink-0"
              disabled={safePage <= 1}
              onClick={() => onPageChange(safePage - 1)}
              title="Página anterior"
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span className="text-xs text-muted-foreground tabular-nums">
              {safePage} / {totalPages}
            </span>
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="h-8 w-8 shrink-0"
              disabled={safePage >= totalPages}
              onClick={() => onPageChange(safePage + 1)}
              title="Próxima página"
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

function LeadCard({
  lead,
  stage,
  label,
  phone,
  opening,
  onOpenChat,
  onRibbonDrop,
}: {
  lead: Lead;
  stage: Stage;
  label: string;
  phone?: string;
  opening: boolean;
  onOpenChat: (lead: Lead) => void;
  onRibbonDrop: (leadId: string, stageId: string) => void;
}) {
  const [ribbonOver, setRibbonOver] = useState(false);

  return (
    <Card
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData('leadId', lead.id);
        e.dataTransfer.effectAllowed = 'move';
      }}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes(RIBBON_DRAG_TYPE)) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'copy';
        setRibbonOver(true);
      }}
      onDragLeave={() => setRibbonOver(false)}
      onDrop={(e) => {
        const raw = e.dataTransfer.getData(RIBBON_DRAG_TYPE);
        if (!raw) return;
        e.preventDefault();
        e.stopPropagation();
        setRibbonOver(false);
        try {
          const dropped = JSON.parse(raw) as PipelineStage;
          if (dropped.id && dropped.id !== lead.stage_id) {
            onRibbonDrop(lead.id, dropped.id);
          }
        } catch {
          toast.error('Erro ao ler a fita de atendimento');
        }
      }}
      className={cn(
        'relative cursor-grab overflow-hidden transition-shadow hover:shadow-md active:cursor-grabbing',
        ribbonOver && 'bg-primary/5 ring-2 ring-inset ring-primary'
      )}
    >
      <div
        className="absolute inset-y-0 left-0 w-1.5"
        style={{ backgroundColor: stage.color }}
        title={stage.name}
      />
      <CardHeader className="p-4 pb-2 pl-5">
        <CardTitle className="flex items-center gap-1.5 text-sm leading-snug">
          <ClientCompanyIcon hasCnpj={lead.clients?.cnpj} className="h-3.5 w-3.5" />
          <ContactNameBadge
            name={label}
            stageColor={stage.color}
            stageName={stage.name}
            bold
            className="min-w-0 truncate text-sm"
          />
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-1 p-4 pl-5 pt-0">
        {lead.clients?.cpf && (
          <p className="text-xs text-muted-foreground">
            CPF: {formatCpf(lead.clients.cpf)}
          </p>
        )}
        {lead.clients?.cnpj && (
          <p className="text-xs text-muted-foreground">
            CNPJ: {lead.clients.cnpj}
          </p>
        )}
        {phone && (
          <p className="text-xs text-muted-foreground">
            Celular: {formatPhone(phone)}
          </p>
        )}
        {lead.clients?.company && (
          <p className="truncate text-xs font-medium text-primary/90">
            {lead.clients.company}
          </p>
        )}
        {phone && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="mt-2 h-8 w-full gap-1.5"
            disabled={opening}
            onClick={(e) => {
              e.stopPropagation();
              onOpenChat(lead);
            }}
          >
            {opening ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <MessageCircle className="h-3.5 w-3.5" />
            )}
            Conversa
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

export function LeadsPage() {
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState('');
  const [cpf, setCpf] = useState('');
  const [phone, setPhone] = useState('');
  const [registrationCompany, setRegistrationCompany] = useState<LeadRegistrationCompany>(
    LEAD_REGISTRATION_COMPANIES[0]
  );
  const [trashDragOver, setTrashDragOver] = useState(false);
  const [stagePages, setStagePages] = useState<Record<string, number>>({});
  const [searchTerm, setSearchTerm] = useState('');
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const resetForm = () => {
    setName('');
    setCpf('');
    setPhone('');
    setRegistrationCompany(LEAD_REGISTRATION_COMPANIES[0]);
  };

  const {
    data: pipelines,
    isLoading: loadingPipelines,
    isError: pipelinesError,
    refetch: refetchPipelines,
  } = useQuery({
    queryKey: ['pipelines'],
    queryFn: () => api.get('/leads/pipelines').then((r) => r.data.data),
  });

  const pipeline = pipelines?.[0];
  const stages: Stage[] = [...(pipeline?.pipeline_stages || [])].sort(
    (a, b) => a.sort_order - b.sort_order
  );

  const {
    data: leadsData,
    isLoading: loadingLeads,
    isError: leadsError,
    refetch: refetchLeads,
  } = useQuery({
    queryKey: ['leads', pipeline?.id],
    queryFn: () =>
      api.get('/leads', { params: { pipeline_id: pipeline?.id, limit: 200 } }).then((r) => r.data.data),
    enabled: !!pipeline?.id,
  });

  const leads: Lead[] = leadsData?.data || [];

  const createMutation = useMutation({
    mutationFn: (data: {
      name: string;
      cpf: string;
      phone: string;
      registration_company: LeadRegistrationCompany;
      pipeline_id: string;
      stage_id: string;
    }) => api.post('/leads', data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      queryClient.invalidateQueries({ queryKey: ['clients'] });
      setShowForm(false);
      resetForm();
      toast.success('Lead criado!');
    },
    onError: (err: { response?: { data?: { error?: string } } }) =>
      toast.error(err.response?.data?.error || 'Erro ao criar lead'),
  });

  const moveMutation = useMutation({
    mutationFn: ({ id, stage_id }: { id: string; stage_id: string }) =>
      api.patch(`/leads/${id}/stage`, { stage_id }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['leads'] }),
    onError: () => toast.error('Erro ao mover lead'),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/leads/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      toast.success('Lead excluído!');
    },
    onError: (err: { response?: { data?: { error?: string } } }) =>
      toast.error(err.response?.data?.error || 'Erro ao excluir lead'),
  });

  const openChatMutation = useMutation({
    mutationFn: (lead: Lead) => {
      const phone = lead.clients?.phone || lead.clients?.whatsapp;
      if (!phone) throw new Error('Este lead não possui telefone');
      return api
        .post('/whatsapp/conversations/resolve', {
          phone,
          name: getLeadLabel(lead),
        })
        .then((r) => r.data.data as { conversation_id: string; instance_id: string });
    },
    onSuccess: (data) => {
      navigate(`/whatsapp?instance=${data.instance_id}&conversation=${data.conversation_id}`);
    },
    onError: (err: { response?: { data?: { error?: string } } } & Error) =>
      toast.error(err.response?.data?.error || err.message || 'Erro ao abrir conversa'),
  });

  const handleDrop = (leadId: string, stageId: string) => {
    moveMutation.mutate({ id: leadId, stage_id: stageId });
  };

  const handleTrashDrop = (leadId: string) => {
    const lead = leads.find((l) => l.id === leadId);
    const label =
      lead?.clients?.name && isLikelyLidOrRawId(lead.title)
        ? lead.clients.name
        : lead?.title || 'este lead';

    if (window.confirm(`Excluir o lead "${label}"? Esta ação não pode ser desfeita.`)) {
      deleteMutation.mutate(leadId);
    }
  };

  const getLeadLabel = (lead: Lead) =>
    lead.clients?.name && isLikelyLidOrRawId(lead.title) ? lead.clients.name : lead.title;

  const filteredLeads = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    if (!term) return leads;
    const digits = term.replace(/\D/g, '');
    return leads.filter((lead) => {
      const label = getLeadLabel(lead).toLowerCase();
      const name = (lead.clients?.name || '').toLowerCase();
      const avalista = (lead.clients?.avalista_name || '').toLowerCase();
      const emergency = (lead.clients?.emergency_contact_name || '').toLowerCase();
      const phone = (lead.clients?.phone || lead.clients?.whatsapp || '').replace(/\D/g, '');
      const matchesText =
        label.includes(term) ||
        name.includes(term) ||
        avalista.includes(term) ||
        emergency.includes(term);
      const matchesPhone = digits.length >= 3 && phone.includes(digits);
      return matchesText || matchesPhone;
    });
  }, [leads, searchTerm]);

  const getStagePage = (stageId: string) => stagePages[stageId] ?? 1;
  const setStagePage = (stageId: string, page: number) => {
    setStagePages((prev) => ({ ...prev, [stageId]: page }));
  };

  const isLoading = loadingPipelines || loadingLeads;
  const hasError = pipelinesError || leadsError;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Pipeline de Leads</h1>
          <p className="text-muted-foreground">
            {loadingPipelines ? 'Carregando...' : pipeline?.name || 'Nenhum pipeline configurado'}
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="icon"
            title="Atualizar"
            onClick={() => {
              refetchPipelines();
              refetchLeads();
            }}
          >
            <RefreshCw className={cn('h-4 w-4', isLoading && 'animate-spin')} />
          </Button>
          <Button onClick={() => setShowForm(true)} disabled={!stages.length}>
            <Plus className="h-4 w-4" />
            Novo Lead
          </Button>
        </div>
      </div>

      <div className="relative max-w-md">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          placeholder="Buscar por nome, avalista, emergência ou celular..."
          className="pl-9"
        />
      </div>

      {hasError && (
        <Card className="border-destructive/50 bg-destructive/5">
          <CardContent className="p-4 text-sm text-destructive">
            Erro ao carregar o pipeline. Clique em atualizar para tentar novamente.
          </CardContent>
        </Card>
      )}

      {showForm && stages.length > 0 && pipeline && (
        <Card>
          <CardContent className="p-6">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                createMutation.mutate({
                  name: name.trim(),
                  cpf,
                  phone,
                  registration_company: registrationCompany,
                  pipeline_id: pipeline.id,
                  stage_id:
                    stages.find((s) => s.stage === 'documentation')?.id || stages[0].id,
                });
              }}
              className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
            >
              <div className="space-y-2">
                <Label>Nome *</Label>
                <Input value={name} onChange={(e) => setName(e.target.value)} required />
              </div>
              <div className="space-y-2">
                <Label>CPF *</Label>
                <Input
                  value={cpf}
                  onChange={(e) => setCpf(formatCpf(e.target.value))}
                  placeholder="000.000.000-00"
                  required
                />
              </div>
              <div className="space-y-2">
                <Label>Celular *</Label>
                <Input
                  value={phone}
                  onChange={(e) => setPhone(formatPhone(e.target.value))}
                  placeholder="(00) 00000-0000"
                  required
                />
              </div>
              <div className="space-y-2 sm:col-span-2 lg:col-span-3">
                <Label>Empresa do cadastro *</Label>
                <select
                  value={registrationCompany}
                  onChange={(e) =>
                    setRegistrationCompany(e.target.value as LeadRegistrationCompany)
                  }
                  className="flex h-10 w-full max-w-md rounded-md border border-input bg-background px-3 py-2 text-sm"
                  required
                >
                  {LEAD_REGISTRATION_COMPANIES.map((company) => (
                    <option key={company} value={company}>
                      {company}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex gap-2 sm:col-span-2 lg:col-span-3">
                <Button type="submit" disabled={createMutation.isPending}>
                  Criar lead
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setShowForm(false);
                    resetForm();
                  }}
                >
                  Cancelar
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {!loadingPipelines && stages.length === 0 && (
        <Card>
          <CardContent className="p-8 text-center text-muted-foreground">
            Nenhum estágio encontrado no pipeline.
          </CardContent>
        </Card>
      )}

      {stages.length > 0 && (
        <div className="space-y-4">
          <div className="flex gap-4 overflow-x-auto pb-4 min-h-[420px]">
            {stages.map((stage) => (
              <StageColumn
                key={stage.id}
                stage={stage}
                leads={filteredLeads.filter((l) => l.stage_id === stage.id)}
                loading={loadingLeads}
                page={getStagePage(stage.id)}
                onPageChange={(page) => setStagePage(stage.id, page)}
                onDrop={(leadId) => handleDrop(leadId, stage.id)}
                getLeadLabel={getLeadLabel}
                onOpenChat={(lead) => openChatMutation.mutate(lead)}
                openingLeadId={openChatMutation.isPending ? openChatMutation.variables?.id ?? null : null}
                onRibbonDrop={(leadId, stageId) => handleDrop(leadId, stageId)}
              />
            ))}
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              setTrashDragOver(true);
            }}
            onDragLeave={() => setTrashDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setTrashDragOver(false);
              const leadId = e.dataTransfer.getData('leadId');
              if (leadId) handleTrashDrop(leadId);
            }}
            className={cn(
              'flex items-center justify-center gap-3 rounded-xl border-2 border-dashed px-6 py-5 transition-all',
              trashDragOver
                ? 'border-destructive bg-destructive/10 scale-[1.01]'
                : 'border-muted-foreground/25 bg-muted/30 hover:border-destructive/40'
            )}
          >
            <Trash2
              className={cn(
                'h-6 w-6 transition-colors',
                trashDragOver ? 'text-destructive' : 'text-muted-foreground'
              )}
            />
            <div className="text-center sm:text-left">
              <p
                className={cn(
                  'text-sm font-medium',
                  trashDragOver ? 'text-destructive' : 'text-foreground'
                )}
              >
                {trashDragOver ? 'Solte para excluir o lead' : 'Arraste um lead aqui para excluir'}
              </p>
              <p className="text-xs text-muted-foreground">A exclusão pede confirmação antes de apagar</p>
            </div>
          </div>
        </div>
      )}

      <LeadRibbonDock hint="Arraste a fita colorida e solte sobre o lead para mudar o estágio." />
    </div>
  );
}
