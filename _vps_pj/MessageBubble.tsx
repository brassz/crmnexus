import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, Check, CheckCheck, Download, FileText, Loader2, Mic } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { formatTime, cn } from '@/lib/utils';

export interface ChatMessage {
  id: string;
  direction: 'inbound' | 'outbound';
  content?: string;
  type: string;
  status?: string;
  created_at: string;
  media_url?: string;
  media_mime_type?: string;
  media_filename?: string;
  metadata?: {
    template_name?: string;
    delivery_error?: {
      code?: number | string | null;
      title?: string | null;
      message?: string | null;
    };
  };
}

function failureBannerText(message: ChatMessage): string {
  const err = message.metadata?.delivery_error;
  const isTemplate = Boolean(message.metadata?.template_name);
  const code = err?.code != null ? String(err.code) : '';
  const raw = `${err?.title || ''} ${err?.message || ''}`.trim();

  if (code === '131047' || /re-engagement|24.?hour|janela/i.test(raw)) {
    return 'Não entregue — fora da janela de 24h. Use um template aprovado da Cloud API.';
  }
  if (code === '131026' || /undeliverable/i.test(raw)) {
    return 'Não entregue — número inválido, sem WhatsApp ou usuário bloqueou a empresa.';
  }
  if (code === '131048' || /spam|rate.?limit/i.test(raw)) {
    return 'Não entregue — limite de envio da Meta atingido. Tente mais tarde.';
  }
  if (isTemplate) {
    return raw
      ? `Template não entregue — ${raw}`
      : 'Template aceito pela Meta, mas não chegou ao aparelho do cliente (número inválido, sem WhatsApp ou bloqueio).';
  }
  if (raw) return `Não entregue — ${raw}`;
  return 'Não entregue — aguarde o cliente enviar mensagem primeiro (janela de 24h da Cloud API).';
}

interface MediaPayload {
  base64: string;
  mimetype: string;
  fileName: string;
}

const MEDIA_TYPES = new Set(['image', 'audio', 'video', 'document', 'sticker']);
const MEDIA_PLACEHOLDERS = new Set(['[Imagem]', '[Vídeo]', '[Áudio]', '[Documento]', '[Sticker]', '[sticker]']);

function useMediaBlob(messageId: string, enabled: boolean) {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['message-media', messageId],
    queryFn: () => api.get(`/whatsapp/messages/${messageId}/media`).then((r) => r.data.data as MediaPayload),
    enabled,
    staleTime: 1000 * 60 * 30,
    retry: 1,
  });

  const blobUrl = useMemo(() => {
    if (!data?.base64) return null;
    try {
      const binary = atob(data.base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const blob = new Blob([bytes], { type: data.mimetype });
      return URL.createObjectURL(blob);
    } catch {
      return null;
    }
  }, [data]);

  useEffect(() => {
    return () => {
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    };
  }, [blobUrl]);

  return { data, blobUrl, isLoading, isError };
}

function MessageTimestamp({ time, className }: { time: string; className?: string }) {
  return (
    <span className={cn('text-[11px] leading-none text-[#667781] dark:text-[#8696a0]', className)}>
      {formatTime(time)}
    </span>
  );
}

function DeliveryTicks({
  status,
  className,
}: {
  status?: string;
  className?: string;
}) {
  const normalized = (status || 'sent').toLowerCase();
  const isRead = normalized === 'read' || normalized === 'played';
  const isDelivered = normalized === 'delivered' || isRead;
  const isFailed = normalized === 'failed';

  if (isFailed) {
    return (
      <span className={cn('text-[11px] leading-none text-red-500', className)} title="Não entregue">
        !
      </span>
    );
  }

  if (isDelivered) {
    return (
      <CheckCheck
        className={cn(
          'h-3.5 w-3.5 shrink-0',
          isRead ? 'text-[#53bdeb]' : 'text-[#667781] dark:text-[#8696a0]',
          className
        )}
        strokeWidth={2.25}
        aria-label={isRead ? 'Visto' : 'Entregue'}
      />
    );
  }

  return (
    <Check
      className={cn('h-3.5 w-3.5 shrink-0 text-[#667781] dark:text-[#8696a0]', className)}
      strokeWidth={2.25}
      aria-label="Enviado"
    />
  );
}

function ArchiveDocumentButton({
  messageId,
  alreadyArchived,
}: {
  messageId: string;
  alreadyArchived?: boolean;
}) {
  const queryClient = useQueryClient();
  const [archived, setArchived] = useState(Boolean(alreadyArchived));

  const archiveMutation = useMutation({
    mutationFn: () => api.post(`/whatsapp/messages/${messageId}/archive-document`),
    onSuccess: (res) => {
      setArchived(true);
      queryClient.invalidateQueries({ queryKey: ['documents'] });
      const name = (res.data.data as { name?: string })?.name;
      toast.success(name ? `Arquivado como ${name}` : 'Documento arquivado na Documentação');
    },
    onError: (err: { response?: { data?: { error?: string } } }) =>
      toast.error(err.response?.data?.error || 'Erro ao arquivar documento'),
  });

  if (archived) {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-2 py-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
        <Check className="h-3 w-3" />
        Arquivado
      </span>
    );
  }

  return (
    <button
      type="button"
      disabled={archiveMutation.isPending}
      onClick={() => archiveMutation.mutate()}
      className="inline-flex items-center gap-1.5 rounded-md bg-[#00a884] px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-[#008069] disabled:opacity-50"
    >
      {archiveMutation.isPending ? (
        <Loader2 className="h-3 w-3 animate-spin" />
      ) : (
        <Archive className="h-3 w-3" />
      )}
      Arquivar
    </button>
  );
}

function MediaContent({
  message,
  canArchive,
}: {
  message: ChatMessage;
  canArchive?: boolean;
}) {
  const isMedia = MEDIA_TYPES.has(message.type);
  const { data, blobUrl, isLoading, isError } = useMediaBlob(message.id, isMedia);

  if (!isMedia) return null;

  if (isLoading) {
    return (
      <div className="flex items-center justify-center gap-2 py-6 px-4 text-[#667781] dark:text-[#8696a0]">
        <Loader2 className="h-4 w-4 animate-spin" />
        <span className="text-xs">Carregando mídia...</span>
      </div>
    );
  }

  if (isError || !blobUrl) {
    return (
      <p className="px-2 py-1 text-xs italic text-[#667781] dark:text-[#8696a0]">
        Mídia indisponível
      </p>
    );
  }

  const mimetype = data?.mimetype || message.media_mime_type || '';
  const fileName = data?.fileName || message.media_filename || 'arquivo';
  const isPdf = mimetype.includes('pdf') || fileName.toLowerCase().endsWith('.pdf');

  if (message.type === 'image' || message.type === 'sticker') {
    return (
      <div className="overflow-hidden rounded-md">
        <a href={blobUrl} target="_blank" rel="noopener noreferrer" className="block">
          <img
            src={blobUrl}
            alt={message.content || 'Imagem'}
            className="max-h-[280px] w-full max-w-[330px] rounded-md object-cover"
          />
        </a>
        {canArchive && (
          <div className="flex justify-end bg-black/25 px-2 py-1.5">
            <ArchiveDocumentButton messageId={message.id} />
          </div>
        )}
      </div>
    );
  }

  if (message.type === 'audio') {
    return (
      <div className="flex min-w-[240px] items-center gap-2 px-1 py-1">
        <Mic className="h-4 w-4 shrink-0 text-[#00a884]" />
        <audio controls preload="metadata" className="h-9 w-full max-w-[260px]">
          <source src={blobUrl} type={mimetype || undefined} />
          {/* fallback sem type para browsers chatos com codecs WhatsApp */}
          <source src={blobUrl} />
        </audio>
      </div>
    );
  }

  if (message.type === 'video') {
    return (
      <div className="overflow-hidden rounded-md">
        <video controls preload="metadata" className="max-h-[280px] w-full max-w-[330px] rounded-md">
          <source src={blobUrl} type={mimetype} />
        </video>
        {canArchive && (
          <div className="flex justify-end bg-black/25 px-2 py-1.5">
            <ArchiveDocumentButton messageId={message.id} />
          </div>
        )}
      </div>
    );
  }

  if (message.type === 'document') {
    if (isPdf) {
      return (
        <div className="w-[280px] max-w-full overflow-hidden rounded-md border border-[#e9edef] dark:border-[#2a3942]">
          <iframe
            src={blobUrl}
            title={fileName}
            className="h-[320px] w-full bg-white"
          />
          <div className="flex items-center justify-between gap-2 border-t border-[#e9edef] bg-[#f0f2f5] px-3 py-2 dark:border-[#2a3942] dark:bg-[#2a3942]">
            <a
              href={blobUrl}
              download={fileName}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-2 text-xs text-[#00a884] hover:underline"
            >
              <Download className="h-3.5 w-3.5" />
              Baixar PDF
            </a>
            {canArchive && <ArchiveDocumentButton messageId={message.id} />}
          </div>
        </div>
      );
    }

    return (
      <div className="min-w-[220px] overflow-hidden rounded-md bg-[#f0f2f5]/80 dark:bg-[#2a3942]/80">
        <a
          href={blobUrl}
          download={fileName}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center gap-3 px-3 py-2.5 transition-colors hover:bg-[#e9edef] dark:hover:bg-[#2a3942]"
        >
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#00a884]/15">
            <FileText className="h-5 w-5 text-[#00a884]" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-[#111b21] dark:text-[#e9edef]">{fileName}</p>
            <p className="text-[11px] text-[#667781] dark:text-[#8696a0]">Documento · toque para baixar</p>
          </div>
        </a>
        {canArchive && (
          <div className="flex justify-end border-t border-[#e9edef]/80 px-3 py-2 dark:border-[#2a3942]">
            <ArchiveDocumentButton messageId={message.id} />
          </div>
        )}
      </div>
    );
  }

  return null;
}

export function MessageBubble({ message }: { message: ChatMessage }) {
  const isOutbound = message.direction === 'outbound';
  const isFailed = message.status === 'failed';
  const isMedia = MEDIA_TYPES.has(message.type);
  const contentTrim = message.content?.trim() || '';
  const hasCaption =
    Boolean(contentTrim) &&
    message.type !== 'text' &&
    !MEDIA_PLACEHOLDERS.has(contentTrim);
  const showText = message.type === 'text' || hasCaption;
  const canArchive =
    (message.type === 'document' || message.type === 'image' || message.type === 'video') &&
    message.direction === 'inbound';

  return (
    <div className={cn('flex w-full flex-col', isOutbound ? 'items-end' : 'items-start')}>
      {isFailed && (
        <p className="mb-1 max-w-[min(75%,420px)] text-[11px] text-red-600 dark:text-red-400">
          {failureBannerText(message)}
        </p>
      )}
      <div className={cn('flex w-full', isOutbound ? 'justify-end' : 'justify-start')}>
      <div
        className={cn(
          'relative max-w-[min(75%,420px)] rounded-lg',
          isMedia ? 'overflow-hidden p-[3px]' : 'px-[9px] py-[6px] pt-[5px]',
          isFailed && 'opacity-70 ring-1 ring-red-400/60',
          isOutbound
            ? 'whatsapp-bubble-out rounded-tr-none text-[#111b21] dark:text-[#e9edef]'
            : 'whatsapp-bubble-in rounded-tl-none text-[#111b21] dark:text-[#e9edef]'
        )}
      >
        <MediaContent message={message} canArchive={canArchive} />

        {showText && (
          <p className={cn(
            'whitespace-pre-wrap break-words text-[14.2px] leading-[19px]',
            isMedia && 'px-1.5 pb-0.5 pt-1'
          )}>
            {message.content}
          </p>
        )}

        {!showText && !isMedia && message.content && (
          <p className="whitespace-pre-wrap break-words text-[14.2px] leading-[19px]">
            {message.content}
          </p>
        )}

        <div
          className={cn(
            'flex items-center justify-end gap-1',
            isMedia && !showText
              ? 'absolute bottom-1.5 right-2 rounded px-1 py-0.5 bg-black/40'
              : 'mt-0.5'
          )}
        >
          <MessageTimestamp
            time={message.created_at}
            className={isMedia && !showText ? 'text-white/90' : undefined}
          />
          {isOutbound && (
            <DeliveryTicks
              status={message.status}
              className={isMedia && !showText && message.status !== 'read' && message.status !== 'played' ? 'text-white/90' : undefined}
            />
          )}
        </div>
      </div>
      </div>
    </div>
  );
}
