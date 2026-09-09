import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Pause, Play, X, Zap } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import {
  DispatchProgressPanel,
  type DispatchProgress,
} from '@/components/whatsapp/DispatchProgressPanel';
import { CobrancaTemplateDialog } from '@/components/whatsapp/CobrancaTemplateDialog';

interface DispatchAutomation {
  id: string;
  name: string;
  is_active: boolean;
  trigger_config?: { kind?: string };
}

function isCobranca24h(a: DispatchAutomation) {
  return a.trigger_config?.kind === 'cobranca_24h';
}

export function WhatsAppQuickActionsFab() {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [dismissedIds, setDismissedIds] = useState<string[]>([]);
  const [templateDialogFor, setTemplateDialogFor] = useState<string | null>(null);

  const { data: automations } = useQuery({
    queryKey: ['automations'],
    queryFn: () => api.get('/automations').then((r) => r.data.data as DispatchAutomation[]),
  });

  const dispatchList = (automations || []).filter(isCobranca24h);

  const { data: runs } = useQuery({
    queryKey: ['dispatch-runs'],
    queryFn: () =>
      api.get('/automations/cobranca/runs').then((r) => r.data.data as DispatchProgress[]),
    refetchInterval: (q) => {
      const data = q.state.data || [];
      return data.some((r) => r.running) ? 1500 : 6000;
    },
  });

  const activeRuns = (runs || []).filter((r) => r.running && !dismissedIds.includes(r.automation_id));
  const finishedVisible = (runs || []).filter(
    (r) => !r.running && r.processed > 0 && !dismissedIds.includes(r.automation_id)
  );
  const panelRun = activeRuns[0] || finishedVisible[0] || null;

  const runMutation = useMutation({
    mutationFn: (vars: {
      id: string;
      template_name?: string;
      template_language?: string;
      companies?: string[];
      instance_id?: string;
    }) =>
      api.post(`/automations/${vars.id}/cobranca/run`, {
        skip_duplicates: false,
        template_name: vars.template_name,
        template_language: vars.template_language,
        companies: vars.companies,
        instance_id: vars.instance_id,
      }),
    onSuccess: (res, vars) => {
      const data = res.data.data as { total_pending: number };
      queryClient.invalidateQueries({ queryKey: ['dispatch-runs'] });
      queryClient.invalidateQueries({ queryKey: ['automation-run-status', vars.id] });
      setDismissedIds((prev) => prev.filter((x) => x !== vars.id));
      setTemplateDialogFor(null);
      setOpen(false);
      toast.success(`Disparo iniciado — ${data.total_pending} pendente(s)`);
    },
    onError: (err: { response?: { data?: { error?: string } } }) =>
      toast.error(err.response?.data?.error || 'Erro ao executar'),
  });

  const stopMutation = useMutation({
    mutationFn: (id: string) => api.post(`/automations/${id}/cobranca/stop`),
    onSuccess: (_res, id) => {
      queryClient.invalidateQueries({ queryKey: ['dispatch-runs'] });
      queryClient.invalidateQueries({ queryKey: ['automation-run-status', id] });
      toast.success('Parando…');
    },
    onError: (err: { response?: { data?: { error?: string } } }) =>
      toast.error(err.response?.data?.error || 'Nada em execução'),
  });

  const toggleMutation = useMutation({
    mutationFn: ({ id, is_active }: { id: string; is_active: boolean }) =>
      api.patch(`/automations/${id}/toggle`, { is_active }),
    onSuccess: (_res, vars) => {
      queryClient.invalidateQueries({ queryKey: ['automations'] });
      toast.success(vars.is_active ? 'Ativado' : 'Pausado');
    },
    onError: () => toast.error('Erro ao alterar status'),
  });

  const isRunningId = (id: string) => (runs || []).some((r) => r.automation_id === id && r.running);

  if (dispatchList.length === 0) return null;

  return (
    <>
      {panelRun && (
        <DispatchProgressPanel
          progress={panelRun}
          onDismiss={() =>
            setDismissedIds((prev) =>
              prev.includes(panelRun.automation_id) ? prev : [...prev, panelRun.automation_id]
            )
          }
        />
      )}

      {open && (
        <button
          type="button"
          className="fixed inset-0 z-40 bg-black/20"
          aria-label="Fechar ações rápidas"
          onClick={() => setOpen(false)}
        />
      )}

      <div className="fixed bottom-6 right-6 z-50 flex flex-col items-end gap-3">
        {open && (
          <div className="w-[min(100vw-3rem,300px)] overflow-hidden rounded-2xl border border-[#2a3942] bg-[#1f2c33] shadow-2xl animate-in fade-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between border-b border-[#2a3942] px-3.5 py-2.5">
              <div className="flex items-center gap-2">
                <Zap className="h-4 w-4 text-[#00a884]" />
                <span className="text-sm font-semibold text-[#e9edef]">Ações rápidas</span>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-lg p-1 text-[#8696a0] hover:bg-[#2a3942] hover:text-[#e9edef]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <ul className="divide-y divide-[#2a3942] p-1.5">
              {dispatchList.map((automation) => {
                const running = isRunningId(automation.id);
                const busy =
                  runMutation.isPending ||
                  stopMutation.isPending ||
                  toggleMutation.isPending;

                return (
                  <li key={automation.id} className="rounded-xl px-2.5 py-2.5">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-[#e9edef]">
                          Cobranças 24h
                        </p>
                        <p className="text-[11px] text-[#8696a0]">
                          {running
                            ? 'Em execução'
                            : automation.is_active
                              ? 'Agenda ativa'
                              : 'Pausado'}
                        </p>
                      </div>
                      {running && (
                        <span className="shrink-0 rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-semibold uppercase text-amber-300">
                          Live
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        disabled={busy || running}
                        onClick={() =>
                          toggleMutation.mutate({
                            id: automation.id,
                            is_active: !automation.is_active,
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-[#2a3942] px-2.5 py-1.5 text-[11px] font-medium text-[#e9edef] hover:bg-[#2a3942] disabled:opacity-40"
                      >
                        <Pause className="h-3 w-3" />
                        {automation.is_active ? 'Pausar' : 'Ativar'}
                      </button>

                      {running ? (
                        <button
                          type="button"
                          disabled={stopMutation.isPending}
                          onClick={() => stopMutation.mutate(automation.id)}
                          className="inline-flex items-center gap-1 rounded-lg bg-red-600/90 px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-red-600 disabled:opacity-50"
                        >
                          {stopMutation.isPending ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Pause className="h-3 w-3" />
                          )}
                          Parar
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setTemplateDialogFor(automation.id)}
                          className="inline-flex items-center gap-1 rounded-lg bg-[#00a884] px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-[#008069] disabled:opacity-50"
                        >
                          {runMutation.isPending && runMutation.variables?.id === automation.id ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Play className="h-3 w-3" />
                          )}
                          Executar
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className={cn(
            'relative flex h-14 w-14 items-center justify-center rounded-full shadow-lg transition-transform hover:scale-105',
            open ? 'bg-[#2a3942] text-[#e9edef]' : 'bg-[#00a884] text-white'
          )}
          aria-label="Ações rápidas"
        >
          {open ? <X className="h-6 w-6" /> : <Zap className="h-6 w-6" />}
          {activeRuns.length > 0 && !open && (
            <span className="absolute -right-0.5 -top-0.5 h-3.5 w-3.5 rounded-full border-2 border-[#111b21] bg-amber-400" />
          )}
        </button>
      </div>

      <CobrancaTemplateDialog
        open={Boolean(templateDialogFor)}
        submitting={runMutation.isPending}
        onClose={() => setTemplateDialogFor(null)}
        onConfirm={(template) => {
          if (!templateDialogFor) return;
          runMutation.mutate({
            id: templateDialogFor,
            template_name: template.name,
            template_language: template.language,
            companies: template.companies,
            instance_id: template.instance_id,
          });
        }}
      />
    </>
  );
}
