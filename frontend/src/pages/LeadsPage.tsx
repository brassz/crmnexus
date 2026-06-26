import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { formatCurrency, cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

interface Stage {
  id: string;
  name: string;
  stage: string;
  color: string;
  sort_order: number;
}

interface Lead {
  id: string;
  title: string;
  value: number;
  stage_id: string;
  clients?: { name?: string; whatsapp?: string };
  pipeline_stages?: { name: string; stage: string; color: string };
}

export function LeadsPage() {
  const [showForm, setShowForm] = useState(false);
  const [title, setTitle] = useState('');
  const [value, setValue] = useState('');
  const queryClient = useQueryClient();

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
    mutationFn: (data: { title: string; value: number; pipeline_id: string; stage_id: string }) =>
      api.post('/leads', data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      setShowForm(false);
      setTitle('');
      setValue('');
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

  const handleDrop = (leadId: string, stageId: string) => {
    moveMutation.mutate({ id: leadId, stage_id: stageId });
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
                  title,
                  value: parseFloat(value) || 0,
                  pipeline_id: pipeline.id,
                  stage_id: stages[0].id,
                });
              }}
              className="flex flex-wrap gap-4 items-end"
            >
              <div className="space-y-2 flex-1 min-w-[200px]">
                <Label>Título</Label>
                <Input value={title} onChange={(e) => setTitle(e.target.value)} required />
              </div>
              <div className="space-y-2 w-40">
                <Label>Valor (R$)</Label>
                <Input type="number" value={value} onChange={(e) => setValue(e.target.value)} />
              </div>
              <Button type="submit" disabled={createMutation.isPending}>Criar</Button>
              <Button type="button" variant="outline" onClick={() => setShowForm(false)}>Cancelar</Button>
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
        <div className="flex gap-4 overflow-x-auto pb-4 min-h-[420px]">
          {stages.map((stage) => {
            const stageLeads = leads.filter((l) => l.stage_id === stage.id);
            return (
              <div
                key={stage.id}
                className="min-w-[280px] shrink-0"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const leadId = e.dataTransfer.getData('leadId');
                  if (leadId) handleDrop(leadId, stage.id);
                }}
              >
                <div className="flex items-center gap-2 mb-3">
                  <div className="h-3 w-3 rounded-full shrink-0" style={{ backgroundColor: stage.color }} />
                  <h3 className="font-semibold text-sm">{stage.name}</h3>
                  <span className="text-xs text-muted-foreground bg-muted rounded-full px-2 py-0.5">
                    {stageLeads.length}
                  </span>
                </div>
                <div className="space-y-3 min-h-[360px] rounded-xl bg-muted/50 p-3">
                  {loadingLeads ? (
                    <p className="text-xs text-muted-foreground text-center py-4">Carregando...</p>
                  ) : stageLeads.length === 0 ? (
                    <p className="text-xs text-muted-foreground text-center py-4 opacity-60">
                      Arraste leads aqui
                    </p>
                  ) : (
                    stageLeads.map((lead) => (
                      <Card
                        key={lead.id}
                        draggable
                        onDragStart={(e) => e.dataTransfer.setData('leadId', lead.id)}
                        className="cursor-grab active:cursor-grabbing transition-shadow hover:shadow-md"
                      >
                        <CardHeader className="p-4 pb-2">
                          <CardTitle className="text-sm leading-snug">{lead.title}</CardTitle>
                          {lead.clients?.name && lead.clients.name !== lead.title && (
                            <p className="text-xs text-muted-foreground">{lead.clients.name}</p>
                          )}
                        </CardHeader>
                        <CardContent className="p-4 pt-0">
                          <p className="text-xs text-muted-foreground">
                            {formatCurrency(Number(lead.value) || 0)}
                          </p>
                        </CardContent>
                      </Card>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
