import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText, Loader2, Send, X, Zap } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export interface MetaQuickTemplate {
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
  source_instance_names?: string[];
}

interface QuickTemplatesSidebarProps {
  open: boolean;
  onClose: () => void;
  conversationId: string | null;
  instanceId: string | null;
  contactName?: string;
  enabled: boolean;
}

function replacePreview(template: MetaQuickTemplate, headerParams: string[], bodyParams: string[]) {
  const all = [...headerParams, ...bodyParams];
  let idx = 0;
  const base = template.preview || [template.header, template.body, template.footer].filter(Boolean).join('\n\n') || template.name;
  return base.replace(/\{\{[^}]*\}\}/g, () => all[idx++] ?? '…');
}

export function QuickTemplatesSidebar({
  open,
  onClose,
  conversationId,
  instanceId,
  contactName,
  enabled,
}: QuickTemplatesSidebarProps) {
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<MetaQuickTemplate | null>(null);
  const [headerParams, setHeaderParams] = useState<string[]>([]);
  const [bodyParams, setBodyParams] = useState<string[]>([]);

  const { data: templates, isLoading } = useQuery({
    queryKey: ['whatsapp-templates', 'all'],
    queryFn: () =>
      api
        .get('/whatsapp/templates', { params: { all: true } })
        .then((r) => r.data.data as MetaQuickTemplate[]),
    enabled: enabled && open,
    staleTime: 60_000,
  });

  const sendMutation = useMutation({
    mutationFn: (payload: {
      conversation_id: string;
      instance_id?: string;
      template_name: string;
      language: string;
      header_params?: string[];
      body_params?: string[];
    }) => api.post('/whatsapp/messages/send-template', payload),
    onSuccess: () => {
      if (conversationId) {
        queryClient.invalidateQueries({ queryKey: ['whatsapp-messages', conversationId] });
      }
      if (instanceId) {
        queryClient.invalidateQueries({ queryKey: ['whatsapp-conversations', instanceId] });
      }
      toast.success('Template enviado!');
      setSelected(null);
    },
    onError: (err: { response?: { data?: { error?: string } } }) =>
      toast.error(err.response?.data?.error || 'Erro ao enviar template'),
  });

  const list = templates || [];

  const selectTemplate = (template: MetaQuickTemplate) => {
    const headerCount = template.header_variable_count || 0;
    const bodyCount = template.body_variable_count || 0;
    const defaultsHeader = Array.from({ length: headerCount }, (_, i) =>
      i === 0 ? contactName || '' : ''
    );
    setHeaderParams(defaultsHeader);
    setBodyParams(Array.from({ length: bodyCount }, () => ''));
    setSelected(template);
  };

  const canSend = useMemo(() => {
    if (!selected || !conversationId) return false;
    const headerOk = headerParams.every((v) => v.trim().length > 0);
    const bodyOk = bodyParams.every((v) => v.trim().length > 0);
    return headerOk && bodyOk;
  }, [selected, conversationId, headerParams, bodyParams]);

  const handleSend = () => {
    if (!selected || !conversationId || !canSend) return;
    sendMutation.mutate({
      conversation_id: conversationId,
      instance_id: instanceId || undefined,
      template_name: selected.name,
      language: selected.language || 'pt_BR',
      header_params: headerParams.filter((v) => v.trim()),
      body_params: bodyParams.filter((v) => v.trim()),
    });
  };

  if (!open) return null;

  return (
    <aside className="flex w-full flex-col border-l border-[#e9edef] bg-white dark:border-[#2a3942] dark:bg-[#111b21] lg:w-[320px] lg:max-w-[34%] lg:shrink-0">
      <div className="flex items-center justify-between gap-2 border-b border-[#e9edef] px-4 py-3 dark:border-[#2a3942]">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-[#111b21] dark:text-[#e9edef]">
            <Zap className="h-4 w-4 text-[#00a884]" />
            Mensagens rápidas
          </p>
          <p className="text-[11px] text-[#667781] dark:text-[#8696a0]">
            Templates de todas as conexões Cloud / Datacrazy
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-full p-1.5 text-[#667781] hover:bg-[#f0f2f5] dark:hover:bg-[#2a3942]"
          title="Fechar"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {!enabled ? (
        <div className="p-4 text-sm text-[#667781] dark:text-[#8696a0]">
          Disponíveis em conexões Cloud API e Datacrazy.
        </div>
      ) : !conversationId ? (
        <div className="p-4 text-sm text-[#667781] dark:text-[#8696a0]">
          Selecione uma conversa para enviar um template.
        </div>
      ) : isLoading ? (
        <div className="flex items-center gap-2 p-4 text-sm text-[#667781]">
          <Loader2 className="h-4 w-4 animate-spin" />
          Carregando templates de todas as conexões...
        </div>
      ) : list.length === 0 ? (
        <div className="p-4 text-sm text-[#667781] dark:text-[#8696a0]">
          Nenhum template aprovado encontrado nas conexões.
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto p-3 space-y-2">
          {list.map((template) => {
            const active =
              selected?.name === template.name && selected?.language === template.language;
            return (
              <button
                key={`${template.name}:${template.language}`}
                type="button"
                onClick={() => selectTemplate(template)}
                className={cn(
                  'w-full rounded-lg border p-3 text-left transition-colors',
                  active
                    ? 'border-[#00a884] bg-[#e7fce3] dark:bg-[#005c4b]/30'
                    : 'border-[#e9edef] hover:bg-[#f5f6f6] dark:border-[#2a3942] dark:hover:bg-[#202c33]'
                )}
              >
                <div className="flex items-start gap-2">
                  <FileText className="mt-0.5 h-4 w-4 shrink-0 text-[#00a884]" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-[#111b21] dark:text-[#e9edef]">
                      {template.name}
                    </p>
                    <p className="mt-0.5 text-[11px] text-[#667781] dark:text-[#8696a0]">
                      {template.language}
                      {template.category ? ` · ${template.category}` : ''}
                      {(template.variable_count || 0) > 0
                        ? ` · ${template.variable_count} variável(is)`
                        : ' · pronto'}
                    </p>
                    {template.source_instance_names && template.source_instance_names.length > 0 && (
                      <p className="mt-0.5 truncate text-[10px] text-[#00a884]">
                        {template.source_instance_names.join(' · ')}
                      </p>
                    )}
                    <p className="mt-1 line-clamp-3 text-xs text-[#54656f] dark:text-[#aebac1]">
                      {template.preview || template.body || template.name}
                    </p>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {selected && conversationId && enabled && (
        <div className="border-t border-[#e9edef] p-3 space-y-3 dark:border-[#2a3942]">
          <div>
            <p className="text-xs font-semibold text-[#111b21] dark:text-[#e9edef]">
              Enviar: {selected.name}
            </p>
            <p className="mt-1 whitespace-pre-wrap text-[11px] text-[#667781] dark:text-[#8696a0]">
              {replacePreview(selected, headerParams, bodyParams)}
            </p>
          </div>

          {headerParams.map((value, index) => (
            <div key={`h-${index}`} className="space-y-1">
              <Label className="text-xs">Cabeçalho {index + 1}</Label>
              <Input
                value={value}
                onChange={(e) =>
                  setHeaderParams((prev) => prev.map((v, i) => (i === index ? e.target.value : v)))
                }
                placeholder={index === 0 ? 'Nome do cliente' : `Valor ${index + 1}`}
                className="h-9 text-sm"
              />
            </div>
          ))}

          {bodyParams.map((value, index) => (
            <div key={`b-${index}`} className="space-y-1">
              <Label className="text-xs">
                Corpo {index + 1}
                {selected.name === 'novixlembrete' && index === 0
                  ? ' (valor)'
                  : selected.name === 'novixlembrete' && index === 1
                    ? ' (vencimento)'
                    : ''}
              </Label>
              <Input
                value={value}
                onChange={(e) =>
                  setBodyParams((prev) => prev.map((v, i) => (i === index ? e.target.value : v)))
                }
                placeholder={
                  selected.name === 'novixlembrete'
                    ? index === 0
                      ? 'Ex: R$ 150,00'
                      : 'Ex: 15/07/2026'
                    : `Variável ${index + 1}`
                }
                className="h-9 text-sm"
              />
            </div>
          ))}

          <Button
            className="w-full bg-[#00a884] hover:bg-[#008069]"
            disabled={!canSend || sendMutation.isPending}
            onClick={handleSend}
          >
            {sendMutation.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Send className="h-4 w-4" />
            )}
            Enviar template
          </Button>
        </div>
      )}
    </aside>
  );
}
