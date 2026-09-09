import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertCircle, Loader2, MessageCircle, Send, X } from 'lucide-react';
import { api } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import { formatStoredPhone } from '@/lib/br-masks';

interface WhatsAppInstance {
  id: string;
  name: string;
  instance_name: string;
  status: string;
  phone_number?: string | null;
  integration_type?: string;
  admin_only?: boolean;
}

interface MetaTemplate {
  name: string;
  status: string;
  language: string;
  category?: string;
  header?: string;
  body?: string;
  footer?: string;
  preview?: string;
  variable_count?: number;
  header_variable_count?: number;
  body_variable_count?: number;
}

interface Ficha {
  id: string;
  nome_completo: string;
  whatsapp: string;
  cidade: string;
  valor_desejado: string;
  empresa_nome: string | null;
}

/** Só Cloud API e Datacrazy têm templates aprovados na Meta. */
const TEMPLATE_INTEGRATIONS = new Set(['whatsapp-cloud', 'datacrazy']);

function fillPreview(template: MetaTemplate, params: string[]): string {
  const base = template.preview || [template.header, template.body, template.footer].filter(Boolean).join('\n\n');
  return base.replace(/\{\{(\d+)\}\}/g, (match, index) => {
    const value = params[Number(index) - 1];
    return value?.trim() ? value : match;
  });
}

export function ContatarFichaDialog({
  ficha,
  onClose,
}: {
  ficha: Ficha;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [instanceId, setInstanceId] = useState<string>('');
  const [templateKey, setTemplateKey] = useState<string>('');
  const [headerParams, setHeaderParams] = useState<string[]>([]);
  const [bodyParams, setBodyParams] = useState<string[]>([]);

  const firstName = ficha.nome_completo.trim().split(/\s+/)[0] || '';

  const { data: instances, isLoading: loadingInstances } = useQuery({
    queryKey: ['whatsapp-instances'],
    queryFn: () =>
      api.get('/whatsapp/instances').then((r) => r.data.data as WhatsAppInstance[]),
  });

  // O usuário só recebe as conexões a que tem acesso; destas, aproveitamos as
  // que suportam template. Se houver mais de uma, todas aparecem para escolha.
  const usableInstances = useMemo(
    () =>
      (instances || []).filter((i) =>
        TEMPLATE_INTEGRATIONS.has(i.integration_type || 'baileys')
      ),
    [instances]
  );

  useEffect(() => {
    if (!usableInstances.length) return;
    if (!instanceId || !usableInstances.some((i) => i.id === instanceId)) {
      const preferred =
        usableInstances.find((i) => i.status === 'connected') || usableInstances[0];
      setInstanceId(preferred.id);
    }
  }, [usableInstances, instanceId]);

  const { data: templates, isLoading: loadingTemplates } = useQuery({
    queryKey: ['cadastro-templates', instanceId],
    queryFn: () =>
      api
        .get('/whatsapp/templates', { params: { all: '0', instance_id: instanceId } })
        .then((r) => r.data.data as MetaTemplate[]),
    enabled: Boolean(instanceId),
  });

  const approved = useMemo(
    () => (templates || []).filter((t) => (t.status || '').toUpperCase() === 'APPROVED'),
    [templates]
  );

  const selected = useMemo(
    () => approved.find((t) => `${t.name}::${t.language}` === templateKey) || null,
    [approved, templateKey]
  );

  useEffect(() => {
    if (!approved.length) {
      setTemplateKey('');
      return;
    }
    if (!approved.some((t) => `${t.name}::${t.language}` === templateKey)) {
      setTemplateKey(`${approved[0].name}::${approved[0].language}`);
    }
  }, [approved, templateKey]);

  const headerCount = selected?.header_variable_count ?? 0;
  const bodyCount = selected?.body_variable_count ?? selected?.variable_count ?? 0;

  // Ao trocar de template, redimensiona as variáveis e já sugere o primeiro
  // nome do cliente na primeira do corpo (o caso mais comum nos templates).
  useEffect(() => {
    setHeaderParams(Array.from({ length: headerCount }, () => ''));
    setBodyParams(Array.from({ length: bodyCount }, (_, i) => (i === 0 ? firstName : '')));
  }, [templateKey, headerCount, bodyCount, firstName]);

  const missingParams =
    headerParams.some((p) => !p.trim()) || bodyParams.some((p) => !p.trim());

  const send = useMutation({
    mutationFn: async () => {
      const instance = usableInstances.find((i) => i.id === instanceId);
      if (!instance || !selected) throw new Error('Selecione a conexão e o template');

      // Reaproveita o fluxo já existente do WhatsApp: acha (ou cria) a conversa
      // do número e dispara o template pela conexão escolhida.
      const resolved = await api.post('/whatsapp/conversations/resolve', {
        phone: ficha.whatsapp,
        name: ficha.nome_completo,
        instance_id: instanceId,
      });
      const conversationId = resolved.data.data.conversation_id as string;

      await api.post('/whatsapp/messages/send-template', {
        conversation_id: conversationId,
        instance_id: instanceId,
        template_name: selected.name,
        language: selected.language,
        ...(headerParams.length ? { header_params: headerParams.map((p) => p.trim()) } : {}),
        ...(bodyParams.length ? { body_params: bodyParams.map((p) => p.trim()) } : {}),
      });

      // O conversation_id faz o backend copiar os documentos da ficha para a
      // Documentação do cliente, deixando-os prontos para a análise de crédito.
      await api.post(`/cadastro/fichas/${ficha.id}/contatado`, {
        template_name: selected.name,
        connection_name: instance.name,
        conversation_id: conversationId,
      });

      return conversationId;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['cadastro-fichas'] });
      queryClient.invalidateQueries({ queryKey: ['cadastro-empresas'] });
      queryClient.invalidateQueries({ queryKey: ['whatsapp-conversations'] });
      toast.success(`Template enviado para ${firstName || ficha.nome_completo}`);
      onClose();
    },
    onError: (err: { response?: { data?: { error?: string } }; message?: string }) =>
      toast.error(
        err.response?.data?.error || err.message || 'Não foi possível enviar o template'
      ),
  });

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4">
      <div className="flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-t-xl bg-card shadow-xl sm:rounded-xl">
        <div className="flex items-start justify-between gap-3 border-b p-5">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <MessageCircle className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate font-semibold leading-tight">{ficha.nome_completo}</h2>
              <p className="text-sm text-muted-foreground">
                {formatStoredPhone(ficha.whatsapp)} · {ficha.cidade}
                {ficha.empresa_nome ? ` · ${ficha.empresa_nome}` : ''}
              </p>
            </div>
          </div>
          <Button variant="ghost" size="icon" onClick={onClose} className="shrink-0">
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {loadingInstances ? (
            <div className="flex h-24 items-center justify-center">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          ) : !usableInstances.length ? (
            <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <p className="font-medium">Nenhuma conexão com template disponível</p>
                <p className="mt-1 text-xs">
                  O primeiro contato com quem nunca conversou com você exige um template aprovado
                  na Meta, disponível apenas em conexões Cloud API ou Datacrazy. Peça ao
                  administrador para liberar uma dessas conexões para o seu usuário.
                </p>
              </div>
            </div>
          ) : (
            <>
              <div className="space-y-1.5">
                <Label>Conexão</Label>
                <div className="space-y-2">
                  {usableInstances.map((inst) => (
                    <label
                      key={inst.id}
                      className={cn(
                        'flex cursor-pointer items-center gap-3 rounded-lg border p-3 transition-colors',
                        instanceId === inst.id
                          ? 'border-primary bg-primary/5'
                          : 'hover:bg-accent'
                      )}
                    >
                      <input
                        type="radio"
                        name="connection"
                        checked={instanceId === inst.id}
                        onChange={() => setInstanceId(inst.id)}
                        className="h-4 w-4 shrink-0 cursor-pointer"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{inst.name}</p>
                        <p className="text-xs text-muted-foreground">
                          {inst.phone_number || inst.instance_name}
                          {inst.integration_type === 'datacrazy' ? ' · Datacrazy' : ' · Cloud API'}
                        </p>
                      </div>
                      <span
                        className={cn(
                          'shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium',
                          inst.status === 'connected'
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                            : 'bg-muted text-muted-foreground'
                        )}
                      >
                        {inst.status === 'connected' ? 'Conectada' : inst.status}
                      </span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <Label>Template</Label>
                {loadingTemplates ? (
                  <div className="flex h-10 items-center gap-2 text-sm text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Carregando templates…
                  </div>
                ) : !approved.length ? (
                  <p className="rounded-lg bg-muted/50 p-3 text-sm text-muted-foreground">
                    Esta conexão não tem template aprovado. Cadastre e aprove um template no
                    Gerenciador da Meta para poder iniciar a conversa.
                  </p>
                ) : (
                  <select
                    value={templateKey}
                    onChange={(e) => setTemplateKey(e.target.value)}
                    className="h-10 w-full rounded-lg border border-input bg-transparent px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {approved.map((t) => (
                      <option key={`${t.name}::${t.language}`} value={`${t.name}::${t.language}`}>
                        {t.name} ({t.language})
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {selected && (headerCount > 0 || bodyCount > 0) && (
                <div className="space-y-3">
                  <Label>Variáveis do template</Label>
                  {headerParams.map((value, i) => (
                    <div key={`h-${i}`} className="space-y-1">
                      <p className="text-xs text-muted-foreground">
                        Cabeçalho · {`{{${i + 1}}}`}
                      </p>
                      <Input
                        value={value}
                        onChange={(e) =>
                          setHeaderParams((prev) =>
                            prev.map((p, idx) => (idx === i ? e.target.value : p))
                          )
                        }
                        placeholder="Preencha esta variável"
                      />
                    </div>
                  ))}
                  {bodyParams.map((value, i) => (
                    <div key={`b-${i}`} className="space-y-1">
                      <p className="text-xs text-muted-foreground">Corpo · {`{{${i + 1}}}`}</p>
                      <Input
                        value={value}
                        onChange={(e) =>
                          setBodyParams((prev) =>
                            prev.map((p, idx) => (idx === i ? e.target.value : p))
                          )
                        }
                        placeholder="Preencha esta variável"
                      />
                    </div>
                  ))}
                  {missingParams && (
                    <p className="flex items-center gap-1 text-xs font-medium text-destructive">
                      <AlertCircle className="h-3.5 w-3.5" />
                      A Meta rejeita templates com variável em branco.
                    </p>
                  )}
                </div>
              )}

              {selected && (
                <div className="space-y-1.5">
                  <Label>Prévia da mensagem</Label>
                  <div className="whitespace-pre-wrap rounded-lg bg-[#dcf8c6] p-3 text-sm text-neutral-900 dark:bg-emerald-950/40 dark:text-emerald-50">
                    {fillPreview(selected, [...headerParams, ...bodyParams]) ||
                      'Template sem conteúdo de prévia.'}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t p-5">
          <Button variant="ghost" onClick={onClose} disabled={send.isPending}>
            Cancelar
          </Button>
          <Button
            onClick={() => send.mutate()}
            disabled={
              send.isPending || !instanceId || !selected || missingParams || !usableInstances.length
            }
          >
            {send.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Send className="h-4 w-4" />
            )}
            {send.isPending ? 'Enviando…' : 'Enviar template'}
          </Button>
        </div>
      </div>
    </div>
  );
}
