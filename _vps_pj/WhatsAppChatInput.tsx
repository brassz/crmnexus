import { useEffect, useRef, useState } from 'react';
import { Send, Smile, Paperclip, Mic, X, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { autocorrectOnCommit, autocorrectWhileTyping, applyPtBrAutocorrect } from '@/lib/pt-br-autocorrect';

const COMMON_EMOJIS = [
  '😀', '😂', '😍', '🥰', '😊', '😎', '🤔', '😢', '😡', '👍',
  '👏', '🙏', '❤️', '🔥', '✅', '⭐', '🎉', '💪', '📎', '📷',
  '📄', '🎵', '💬', '📞', '🕐', '💰', '🚀', '⚡', '✨', '🤝',
];

export type OutboundMessageType = 'text' | 'image' | 'video' | 'audio' | 'document';

export interface SendMessagePayload {
  conversation_id: string;
  instance_id?: string;
  content: string;
  type: OutboundMessageType;
  media_url?: string;
  media_mime_type?: string;
  media_filename?: string;
}

interface PendingFile {
  dataUrl: string;
  mimeType: string;
  filename: string;
  type: OutboundMessageType;
  previewUrl?: string;
}

interface WhatsAppChatInputProps {
  messageText: string;
  onMessageTextChange: (value: string) => void;
  onSend: (payload: Omit<SendMessagePayload, 'conversation_id'>) => void;
  sending: boolean;
}

const MAX_FILE_SIZE = 16 * 1024 * 1024;

function resolveMessageType(mimeType: string): OutboundMessageType {
  if (mimeType.startsWith('image/')) return 'image';
  if (mimeType.startsWith('video/')) return 'video';
  if (mimeType.startsWith('audio/')) return 'audio';
  return 'document';
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error('Não foi possível ler o arquivo'));
    reader.readAsDataURL(file);
  });
}

export function WhatsAppChatInput({
  messageText,
  onMessageTextChange,
  onSend,
  sending,
}: WhatsAppChatInputProps) {
  const [showEmojis, setShowEmojis] = useState(false);
  const [pendingFile, setPendingFile] = useState<PendingFile | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }, [messageText]);

  const insertEmoji = (emoji: string) => {
    onMessageTextChange(messageText + emoji);
    setShowEmojis(false);
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (file.size > MAX_FILE_SIZE) {
      alert('Arquivo muito grande. Máximo 16 MB.');
      return;
    }

    try {
      const dataUrl = await readFileAsDataUrl(file);
      const mimeType = file.type || 'application/octet-stream';
      const type = resolveMessageType(mimeType);
      setPendingFile({
        dataUrl,
        mimeType,
        filename: file.name,
        type,
        previewUrl: type === 'image' ? dataUrl : undefined,
      });
    } catch {
      alert('Erro ao carregar arquivo');
    }
  };

  const clearPendingFile = () => setPendingFile(null);

  const submit = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (sending) return;

    if (pendingFile) {
      onSend({
        content: autocorrectOnCommit(messageText).trim(),
        type: pendingFile.type,
        media_url: pendingFile.dataUrl,
        media_mime_type: pendingFile.mimeType,
        media_filename: pendingFile.filename,
      });
      setPendingFile(null);
      return;
    }

    if (!messageText.trim()) return;
    onSend({ content: autocorrectOnCommit(messageText), type: 'text' });
  };

  const handleTextChange = (value: string) => {
    if (value.length - messageText.length > 1) {
      onMessageTextChange(applyPtBrAutocorrect(value));
      return;
    }
    onMessageTextChange(autocorrectWhileTyping(messageText, value));
  };

  const handleBlur = () => {
    const corrected = applyPtBrAutocorrect(messageText);
    if (corrected !== messageText) onMessageTextChange(corrected);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Enter') return;
    if (e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    submit();
  };

  const canSend = Boolean(pendingFile || messageText.trim());

  return (
    <div className="shrink-0 bg-[#f0f2f5] px-4 py-[5px] dark:bg-[#202c33]">
      {pendingFile && (
        <div className="mb-2 flex items-center gap-3 rounded-lg bg-white px-3 py-2 dark:bg-[#2a3942]">
          {pendingFile.previewUrl ? (
            <img src={pendingFile.previewUrl} alt="" className="h-12 w-12 rounded object-cover" />
          ) : (
            <div className="flex h-12 w-12 items-center justify-center rounded bg-[#e9edef] text-xs dark:bg-[#111b21]">
              📎
            </div>
          )}
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm text-[#111b21] dark:text-[#e9edef]">{pendingFile.filename}</p>
            <p className="text-xs text-[#667781] dark:text-[#8696a0]">Legenda opcional abaixo</p>
          </div>
          <button
            type="button"
            onClick={clearPendingFile}
            className="rounded-full p-1 text-[#54656f] hover:bg-[#d1d7db] dark:hover:bg-[#111b21]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      <form onSubmit={submit} className="relative flex items-end gap-2">
        {showEmojis && (
          <div className="absolute bottom-full left-0 z-20 mb-2 grid max-h-40 w-64 grid-cols-8 gap-1 overflow-y-auto rounded-lg border bg-white p-2 shadow-lg dark:border-[#2a3942] dark:bg-[#233138]">
            {COMMON_EMOJIS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                className="rounded p-1 text-lg hover:bg-[#f0f2f5] dark:hover:bg-[#2a3942]"
                onClick={() => insertEmoji(emoji)}
              >
                {emoji}
              </button>
            ))}
          </div>
        )}

        <div className="flex items-center gap-1 pb-1 text-[#54656f] dark:text-[#8696a0]">
          <button
            type="button"
            className={cn(
              'rounded-full p-2 hover:bg-[#d1d7db] dark:hover:bg-[#2a3942]',
              showEmojis && 'bg-[#d1d7db] dark:bg-[#2a3942]'
            )}
            onClick={() => setShowEmojis((v) => !v)}
          >
            <Smile className="h-6 w-6" />
          </button>
          <button
            type="button"
            className="rounded-full p-2 hover:bg-[#d1d7db] dark:hover:bg-[#2a3942]"
            onClick={() => fileInputRef.current?.click()}
          >
            <Paperclip className="h-6 w-6" />
          </button>
          <input
            ref={fileInputRef}
            type="file"
            className="hidden"
            accept="image/*,video/*,audio/*,.pdf,.doc,.docx,.xls,.xlsx,.txt,.zip"
            onChange={handleFileSelect}
          />
        </div>

        <div className="min-w-0 flex-1">
          <textarea
            ref={textareaRef}
            rows={1}
            lang="pt-BR"
            spellCheck
            autoCorrect="on"
            autoCapitalize="sentences"
            placeholder={
              pendingFile
                ? 'Legenda (opcional)'
                : 'Digite uma mensagem (Shift+Enter para nova linha)'
            }
            value={messageText}
            onChange={(e) => handleTextChange(e.target.value)}
            onKeyDown={handleKeyDown}
            onBlur={handleBlur}
            className="max-h-[120px] min-h-[40px] w-full resize-none rounded-lg border-none bg-white px-4 py-[9px] text-[15px] leading-[1.35] text-[#111b21] outline-none dark:bg-[#2a3942] dark:text-[#e9edef] dark:placeholder:text-[#8696a0]"
          />
        </div>

        {canSend ? (
          <button
            type="submit"
            disabled={sending}
            className="mb-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#00a884] text-white hover:bg-[#008069] disabled:opacity-50"
          >
            {sending ? <Loader2 className="h-5 w-5 animate-spin" /> : <Send className="h-5 w-5" />}
          </button>
        ) : (
          <button
            type="button"
            className="mb-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[#54656f] hover:bg-[#d1d7db] dark:text-[#8696a0] dark:hover:bg-[#2a3942]"
          >
            <Mic className="h-6 w-6" />
          </button>
        )}
      </form>
    </div>
  );
}
