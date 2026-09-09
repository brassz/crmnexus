import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2, MessageSquareText, Send, X } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth.store';
import { isNexusAtendimentoInstance } from '@/lib/nexus-atendimento';
import {
  getWelcomeQuickMessages,
  fillWelcomeMessage,
  type WelcomeQuickMessage,
} from '@/lib/welcome-quick-messages';
import {
  COBRANCA_QUICK_MESSAGES,
  fillCobrancaMessage,
  type CobrancaQuickMessage,
} from '@/lib/cobranca-quick-messages';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

interface WelcomeQuickMessagesSidebarProps {
  open: boolean;
  onClose: () => void;
  conversationId: string | null;
  instanceId: string | null;
  contactName?: string;
  instanceName?: string;
  instanceInternalName?: string;
  instancePhone?: string;
}

export function WelcomeQuickMessagesSidebar({
  open,
  onClose,
  conversationId,
  instanceId,
  contactName,
  instanceName,
  instanceInternalName,
  instancePhone,
}: WelcomeQuickMessagesSidebarProps) {
  const queryClient = useQueryClient();
  const isCobranca = useAuthStore((s) => s.isCobrancaWorkspace());
  const isPjFlow = isNexusAtendimentoInstance({
    name: instanceName,
    instance_name: instanceInternalName,
    phone_number: instancePhone,
  });
  const welcomeMessages = getWelcomeQuickMessages(isPjFlow);
  const [selectedWelcome, setSelectedWelcome] = useState<WelcomeQuickMessage | null>(null);
  const [selectedCobranca, setSelectedCobranca] = useState<CobrancaQuickMessage | null>(null);
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({});

  useEffect(() => {
    setSelectedWelcome(null);
  }, [isPjFlow, instanceId]);

  const sendMutation = useMutation({
    mutationFn: (payload: {
      conversation_id: string;
      instance_id?: string;
      content: string;
      type: 'text';
    }) => api.post('/whatsapp/messages/send', payload),
    onSuccess: () => {
      if (conversationId) {
        queryClient.invalidateQueries({ queryKey: ['whatsapp-messages', conversationId] });
      }
      if (instanceId) {
        queryClient.invalidateQueries({ queryKey: ['whatsapp-conversations', instanceId] });
      }
      toast.success('Mensagem enviada!');
      setSelectedWelcome(null);
      setSelectedCobranca(null);
    },
    onError: (err: { response?: { data?: { error?: string } } }) =>
      toast.error(err.response?.data?.error || 'Erro ao enviar mensagem'),
  });

  const preview = useMemo(() => {
    if (isCobranca && selectedCobranca) {
      return fillCobrancaMessage(selectedCobranca.text, fieldValues, contactName);
    }
    if (selectedWelcome) {
      return fillWelcomeMessage(selectedWelcome.text, contactName, undefined, fieldValues);
    }
    return '';
  }, [isCobranca, selectedCobranca, selectedWelcome, fieldValues, contactName]);

  const handleSend = () => {
    if (!conversationId || !preview) return;
    sendMutation.mutate({
      conversation_id: conversationId,
      instance_id: instanceId || undefined,
      content: preview,
      type: 'text',
    });
  };

  if (!open) return null;

  return (
    <aside className="flex w-full flex-col border-l border-[#e9edef] bg-white dark:border-[#2a3942] dark:bg-[#111b21] lg:w-[320px] lg:max-w-[34%] lg:shrink-0">
      <div className="flex items-center justify-between gap-2 border-b border-[#e9edef] px-4 py-3 dark:border-[#2a3942]">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-[#111b21] dark:text-[#e9edef]">
            <MessageSquareText className="h-4 w-4 text-[#00a884]" />
            M. Rápidas
          </p>
          <p className="text-[11px] text-[#667781] dark:text-[#8696a0]">
            {isCobranca
              ? 'Textos de negociação'
              : isPjFlow
                ? 'Mensagens do fluxo PJ (Nexus Oficial)'
                : 'Mensagens do fluxo de boas-vindas'}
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

      {!conversationId ? (
        <div className="p-4 text-sm text-[#667781] dark:text-[#8696a0]">
          Selecione uma conversa para enviar.
        </div>
      ) : isCobranca ? (
        <>
          <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
            {COBRANCA_QUICK_MESSAGES.map((msg) => {
              const active = selectedCobranca?.id === msg.id;
              return (
                <button
                  key={msg.id}
                  type="button"
                  onClick={() => {
                    setSelectedCobranca(msg);
                    setFieldValues({});
                  }}
                  className={cn(
                    'w-full rounded-lg border px-3 py-2.5 text-left transition-colors',
                    active
                      ? 'border-[#00a884] bg-[#e7fce3] dark:bg-[#005c4b]/30'
                      : 'border-transparent hover:bg-[#f0f2f5] dark:hover:bg-[#2a3942]'
                  )}
                >
                  <p className="text-sm font-medium text-[#111b21] dark:text-[#e9edef]">
                    {msg.label}
                  </p>
                  <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-[#667781] dark:text-[#8696a0]">
                    {fillCobrancaMessage(msg.text, {}, contactName)}
                  </p>
                </button>
              );
            })}
          </div>

          {selectedCobranca && (
            <div className="shrink-0 space-y-2 border-t border-[#e9edef] p-3 dark:border-[#2a3942]">
              <p className="text-xs font-medium text-[#111b21] dark:text-[#e9edef]">
                {selectedCobranca.label}
              </p>
              {selectedCobranca.fields.map((field) => (
                <div key={field.key} className="space-y-1">
                  <label className="text-[11px] text-[#667781] dark:text-[#8696a0]">
                    {field.label}
                  </label>
                  <Input
                    value={fieldValues[field.key] || ''}
                    placeholder={field.placeholder}
                    onChange={(e) =>
                      setFieldValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                    }
                    className="h-8 text-sm"
                  />
                </div>
              ))}
              <div className="max-h-32 overflow-y-auto rounded-lg bg-[#f0f2f5] p-2.5 text-[12px] whitespace-pre-wrap text-[#111b21] dark:bg-[#2a3942] dark:text-[#e9edef]">
                {preview}
              </div>
              <Button
                type="button"
                className="w-full bg-[#00a884] hover:bg-[#008069]"
                disabled={sendMutation.isPending}
                onClick={handleSend}
              >
                {sendMutation.isPending ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Send className="mr-2 h-4 w-4" />
                )}
                Enviar no chat
              </Button>
            </div>
          )}
        </>
      ) : (
        <>
          <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
            {welcomeMessages.map((msg) => {
              const active = selectedWelcome?.id === msg.id;
              return (
                <button
                  key={msg.id}
                  type="button"
                  onClick={() => {
                    setSelectedWelcome(msg);
                    setFieldValues({});
                  }}
                  className={cn(
                    'w-full rounded-lg border px-3 py-2.5 text-left transition-colors',
                    active
                      ? 'border-[#00a884] bg-[#e7fce3] dark:bg-[#005c4b]/30'
                      : 'border-transparent hover:bg-[#f0f2f5] dark:hover:bg-[#2a3942]'
                  )}
                >
                  <p className="text-sm font-medium text-[#111b21] dark:text-[#e9edef]">
                    {msg.label}
                  </p>
                  <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-[#667781] dark:text-[#8696a0]">
                    {fillWelcomeMessage(msg.text, contactName, undefined, {})}
                  </p>
                </button>
              );
            })}
          </div>

          {selectedWelcome && (
            <div className="shrink-0 space-y-2 border-t border-[#e9edef] p-3 dark:border-[#2a3942]">
              <p className="text-xs font-medium text-[#111b21] dark:text-[#e9edef]">
                Prévia — {selectedWelcome.label}
              </p>
              {(selectedWelcome.fields || []).map((field) => (
                <div key={field.key} className="space-y-1">
                  <label className="text-[11px] text-[#667781] dark:text-[#8696a0]">
                    {field.label}
                  </label>
                  <Input
                    value={fieldValues[field.key] || ''}
                    placeholder={field.placeholder}
                    onChange={(e) =>
                      setFieldValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                    }
                    className="h-8 text-sm"
                  />
                </div>
              ))}
              <div className="max-h-40 overflow-y-auto rounded-lg bg-[#f0f2f5] p-2.5 text-[12px] whitespace-pre-wrap text-[#111b21] dark:bg-[#2a3942] dark:text-[#e9edef]">
                {preview}
              </div>
              <Button
                type="button"
                className="w-full bg-[#00a884] hover:bg-[#008069]"
                disabled={sendMutation.isPending}
                onClick={handleSend}
              >
                {sendMutation.isPending ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Send className="mr-2 h-4 w-4" />
                )}
                Enviar no chat
              </Button>
            </div>
          )}
        </>
      )}
    </aside>
  );
}
