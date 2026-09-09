import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Plus,
  QrCode,
  Search,
  ArrowLeft,
  RefreshCw,
  MessageCircle,
  MoreVertical,
  X,
  Wifi,
  WifiOff,
  Headphones,
  Trash2,
  Settings,
  Zap,
  MessageSquareText,
  Play,
  XCircle,
  Loader2,
  ChevronDown,
  KeyRound,
  Sparkles,
} from 'lucide-react';
import { ConvertCrmDialog } from '@/components/whatsapp/ConvertCrmDialog';
import { CreditAnalysisDialog, type CreditAnalysisData } from '@/components/whatsapp/CreditAnalysisDialog';
import { LeadRibbonDock, RibbonDropConfirmDialog, type PendingRibbonDrop } from '@/components/whatsapp/LeadRibbonDock';
import { ConversationListItem } from '@/components/whatsapp/ConversationListItem';
import { ChatHeaderDropZone } from '@/components/whatsapp/ChatHeaderDropZone';
import { MessageBubble } from '@/components/whatsapp/MessageBubble';
import { WhatsAppChatInput, type SendMessagePayload } from '@/components/whatsapp/WhatsAppChatInput';
import { WhatsAppAvatar } from '@/components/whatsapp/WhatsAppAvatar';
import { ConversationTagsDialog } from '@/components/whatsapp/ConversationTagsDialog';
import { QuickTemplatesSidebar } from '@/components/whatsapp/QuickTemplatesSidebar';
import { WelcomeQuickMessagesSidebar } from '@/components/whatsapp/WelcomeQuickMessagesSidebar';
import { PixKeysSidebar } from '@/components/whatsapp/PixKeysSidebar';
import { ConversationFlowControls } from '@/components/whatsapp/ConversationFlowControls';
import type { CrmTag } from '@/components/whatsapp/ConversationTags';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { isAwaitingAttendant } from '@/lib/conversation-status';
import { useAuthStore } from '@/stores/auth.store';
import {
  joinConversationRoom,
  joinTenantRoom,
  leaveConversationRoom,
  onWhatsAppMessage,
  onWhatsAppMessageStatus,
} from '@/lib/realtime';

type ConversationListTab = 'chats' | 'attendant';

interface WhatsAppInstance {
  id: string;
  name: string;
  instance_name: string;
  phone_number?: string;
  profile_name?: string;
  status: string;
  qr_code?: string;
  admin_only?: boolean;
  integration_type?: string;
  settings?: {
    cloud_health?: { ok: boolean; error?: string };
    datacrazy_instance_id?: string;
  };
}

interface Conversation {
  id: string;
  instance_id?: string;
  contact_name?: string;
  contact_phone?: string;
  client_name?: string;
  client_cpf?: string | null;
  client_cnpj?: string | null;
  avalista_name?: string | null;
  emergency_contact_name?: string | null;
  last_message_preview?: string;
  last_message_at?: string;
  last_inbound_at?: string | null;
  unread_count: number;
  status: string;
  client_id?: string;
  is_group?: boolean;
  stage_id?: string;
  stage_name?: string;
  stage_color?: string;
  tags?: CrmTag[];
}

interface Message {
  id: string;
  direction: 'inbound' | 'outbound';
  content?: string;
  type: string;
  status?: string;
  created_at: string;
  external_id?: string | null;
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

function formatPhoneBr(phone?: string) {
  if (!phone) return '';
  const d = phone.replace(/\D/g, '');
  if (d.length === 13 && d.startsWith('55')) {
    return `+${d.slice(0, 2)} (${d.slice(2, 4)}) ${d.slice(4, 9)}-${d.slice(9)}`;
  }
  return phone;
}

export function WhatsAppPage() {
  const navigate = useNavigate();
  const [selectedInstanceId, setSelectedInstanceId] = useState<string | null>(null);
  const [selectedConversation, setSelectedConversation] = useState<string | null>(null);
  const [messageText, setMessageText] = useState('');
  const [search, setSearch] = useState('');
  const [showInstanceForm, setShowInstanceForm] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [showInstancePicker, setShowInstancePicker] = useState(false);
  const [instanceName, setInstanceName] = useState('');
  const [instanceSlug, setInstanceSlug] = useState('');
  const [qrCode, setQrCode] = useState<string | null>(null);
  const [reconnectPrompt, setReconnectPrompt] = useState<WhatsAppInstance | null>(null);
  const [deletePrompt, setDeletePrompt] = useState<WhatsAppInstance | null>(null);
  const [deleteConversationPrompt, setDeleteConversationPrompt] = useState<Conversation | null>(null);
  const [crmDialogConv, setCrmDialogConv] = useState<Conversation | null>(null);
  const [tagsDialogConv, setTagsDialogConv] = useState<Conversation | null>(null);
  const [showTemplates, setShowTemplates] = useState(false);
  const [showQuickMessages, setShowQuickMessages] = useState(false);
  const [showPixKeys, setShowPixKeys] = useState(false);
  const [creditAnalysisOpen, setCreditAnalysisOpen] = useState(false);
  const [creditAnalysis, setCreditAnalysis] = useState<CreditAnalysisData | null>(null);
  const [ribbonDrop, setRibbonDrop] = useState<PendingRibbonDrop | null>(null);
  const [listTab, setListTab] = useState<ConversationListTab>('chats');
  const [searchParams, setSearchParams] = useSearchParams();
  const pendingOpenRef = useRef<{ instance?: string; conversation?: string } | null>(null);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);
  const loadingOlderRef = useRef(false);
  const [olderMessages, setOlderMessages] = useState<Message[]>([]);
  const [hasMoreHistory, setHasMoreHistory] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const queryClient = useQueryClient();
  const { user, tenant } = useAuthStore();
  const isAdmin = user?.role === 'admin';
  const canRestoreCloud = isAdmin && tenant?.slug === 'nexus-2-0';
  const canLinkDatacrazy =
    isAdmin && (tenant?.slug === 'nexus' || tenant?.slug === 'nexus-2-0');
  const { data: instances } = useQuery({
    queryKey: ['whatsapp-instances'],
    queryFn: () => api.get('/whatsapp/instances').then((r) => r.data.data as WhatsAppInstance[]),
  });

  useEffect(() => {
    if (!instances?.length) {
      setSelectedInstanceId(null);
      return;
    }
    if (!selectedInstanceId || !instances.some((i) => i.id === selectedInstanceId)) {
      const preferred =
        instances.find((i) => i.status === 'connected') ||
        instances[0];
      setSelectedInstanceId(preferred.id);
    }
  }, [instances, selectedInstanceId]);

  const selectedInstance = instances?.find((i) => i.id === selectedInstanceId);
  const isDatacrazyInstance = selectedInstance?.integration_type === 'datacrazy';

  const { data: conversations, isFetching: isFetchingConversations } = useQuery({
    queryKey: ['whatsapp-conversations', selectedInstanceId],
    queryFn: () =>
      api
        .get('/whatsapp/conversations', { params: { instance_id: selectedInstanceId } })
        .then((r) => r.data.data as Conversation[]),
    enabled: !!selectedInstanceId,
    refetchInterval: isDatacrazyInstance ? 10000 : 8000,
    staleTime: isDatacrazyInstance ? 5000 : 0,
  });

  // Datacrazy: sync em background (não bloqueia a lista) e atualiza quando terminar
  useEffect(() => {
    if (!isDatacrazyInstance || !selectedInstanceId) return;
    let cancelled = false;
    let inFlight = false;

    const runSync = async () => {
      if (inFlight || cancelled) return;
      inFlight = true;
      try {
        const res = await api.post(`/whatsapp/instances/${selectedInstanceId}/sync`);
        const payload = res.data?.data as
          | { skipped?: boolean; rate_limited?: boolean; messages?: number }
          | undefined;
        if (cancelled || payload?.skipped) return;
        if (payload?.rate_limited) return;
        await queryClient.invalidateQueries({
          queryKey: ['whatsapp-conversations', selectedInstanceId],
        });
        if (selectedConversation) {
          await queryClient.invalidateQueries({
            queryKey: ['whatsapp-messages', selectedInstanceId, selectedConversation],
          });
        }
      } catch {
        // sync silencioso — lista local já está visível
      } finally {
        inFlight = false;
      }
    };

    void runSync();
    // Intervalo maior para respeitar rate limit da API Datacrazy
    const timer = window.setInterval(() => void runSync(), 45000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [isDatacrazyInstance, selectedInstanceId, selectedConversation, queryClient]);

  // Tempo real: ao receber mensagem, atualiza lista/chat na hora
  useEffect(() => {
    const tenantId = tenant?.id;
    if (!tenantId) return;
    joinTenantRoom(tenantId);

    const offMessage = onWhatsAppMessage((payload) => {
      if (!payload.instanceId) return;
      if (selectedInstanceId && payload.instanceId !== selectedInstanceId) {
        return;
      }

      // Sobe a conversa no topo na hora (estilo WhatsApp) — inbound e outbound (fora do CRM)
      queryClient.setQueryData(
        ['whatsapp-conversations', payload.instanceId],
        (old: Conversation[] | undefined) => {
          if (!old?.length) return old;
          const idx = old.findIndex((c) => c.id === payload.conversationId);
          if (idx < 0) return old;
          const now = new Date().toISOString();
          const updated = {
            ...old[idx],
            last_message_at: now,
            ...(payload.preview
              ? { last_message_preview: payload.preview }
              : {}),
          };
          const next = old.filter((_, i) => i !== idx);
          next.unshift(updated);
          return next;
        }
      );

      void queryClient.invalidateQueries({
        queryKey: ['whatsapp-conversations', payload.instanceId],
      });
      if (
        selectedConversation &&
        payload.conversationId === selectedConversation &&
        selectedInstanceId === payload.instanceId
      ) {
        void queryClient.invalidateQueries({
          queryKey: ['whatsapp-messages', selectedInstanceId, selectedConversation],
        });
      }
    });

    const offStatus = onWhatsAppMessageStatus((payload) => {
      if (
        selectedConversation &&
        payload.conversationId === selectedConversation &&
        selectedInstanceId === payload.instanceId
      ) {
        void queryClient.invalidateQueries({
          queryKey: ['whatsapp-messages', selectedInstanceId, selectedConversation],
        });
      }
    });

    return () => {
      offMessage();
      offStatus();
    };
  }, [tenant?.id, selectedInstanceId, selectedConversation, queryClient]);

  useEffect(() => {
    if (!selectedConversation) return;
    joinConversationRoom(selectedConversation);
    return () => leaveConversationRoom(selectedConversation);
  }, [selectedConversation]);

  const refreshConversationsMutation = useMutation({
    mutationFn: async () => {
      if (!selectedInstanceId) return [] as Conversation[];
      await api.post(`/whatsapp/instances/${selectedInstanceId}/sync`);
      return api
        .get('/whatsapp/conversations', { params: { instance_id: selectedInstanceId } })
        .then((r) => r.data.data as Conversation[]);
    },
    onSuccess: (data) => {
      if (selectedInstanceId) {
        queryClient.setQueryData(['whatsapp-conversations', selectedInstanceId], data);
      }
      toast.success('Conversas atualizadas!');
    },
    onError: (err: { response?: { data?: { error?: string } } }) =>
      toast.error(err.response?.data?.error || 'Erro ao atualizar conversas'),
  });

  const selectConversation = useCallback(
    (conversationId: string) => {
      setSelectedConversation(conversationId);
      if (selectedInstanceId) {
        queryClient.setQueryData(
          ['whatsapp-conversations', selectedInstanceId],
          (old: Conversation[] | undefined) =>
            old?.map((c) => (c.id === conversationId ? { ...c, unread_count: 0 } : c))
        );
      }
      api
        .post(`/whatsapp/conversations/${conversationId}/read`, {}, {
          params: { instance_id: selectedInstanceId },
        })
        .catch(() => {
        if (selectedInstanceId) {
          queryClient.invalidateQueries({ queryKey: ['whatsapp-conversations', selectedInstanceId] });
        }
      });
    },
    [queryClient, selectedInstanceId]
  );

  useEffect(() => {
    const instanceParam = searchParams.get('instance');
    const conversationParam = searchParams.get('conversation');
    if (!instanceParam && !conversationParam) return;

    pendingOpenRef.current = {
      instance: instanceParam || undefined,
      conversation: conversationParam || undefined,
    };
    if (instanceParam) setSelectedInstanceId(instanceParam);
    setSearchParams({}, { replace: true });
  }, [searchParams, setSearchParams]);

  useEffect(() => {
    const pending = pendingOpenRef.current;
    if (!pending?.conversation || !conversations) return;
    if (conversations.some((c) => c.id === pending.conversation)) {
      selectConversation(pending.conversation);
      pendingOpenRef.current = null;
    }
  }, [conversations, selectConversation]);

  const { data: recentMessages } = useQuery({
    queryKey: ['whatsapp-messages', selectedInstanceId, selectedConversation],
    queryFn: () =>
      api
        .get(`/whatsapp/conversations/${selectedConversation}/messages`, {
          params: { instance_id: selectedInstanceId, limit: 200 },
        })
        .then((r) => {
          const list = (r.data.data || []) as Message[];
          setHasMoreHistory(Boolean(r.data.has_more));
          return list;
        }),
    enabled: !!selectedConversation && !!selectedInstanceId,
    refetchInterval: isDatacrazyInstance ? 12000 : 5000,
    staleTime: isDatacrazyInstance ? 8000 : 2000,
  });

  // Ao trocar de conversa, limpa histórico carregado sob demanda
  useEffect(() => {
    setOlderMessages([]);
    setHasMoreHistory(false);
    loadingOlderRef.current = false;
  }, [selectedConversation]);

  const messages = useMemo(() => {
    const byId = new Map<string, Message>();
    for (const m of olderMessages) byId.set(m.id, m);
    for (const m of recentMessages || []) byId.set(m.id, m);
    return [...byId.values()].sort((a, b) =>
      String(a.created_at).localeCompare(String(b.created_at))
    );
  }, [olderMessages, recentMessages]);

  const loadOlderMessages = useCallback(async () => {
    if (
      !selectedConversation ||
      !selectedInstanceId ||
      !hasMoreHistory ||
      loadingOlderRef.current ||
      !messages.length
    ) {
      return;
    }
    loadingOlderRef.current = true;
    setLoadingOlder(true);
    const container = messagesContainerRef.current;
    const prevHeight = container?.scrollHeight ?? 0;
    const prevTop = container?.scrollTop ?? 0;
    try {
      const oldest = messages[0];
      const res = await api.get(`/whatsapp/conversations/${selectedConversation}/messages`, {
        params: {
          instance_id: selectedInstanceId,
          before: oldest.created_at,
          limit: 200,
        },
      });
      const page = (res.data.data || []) as Message[];
      setHasMoreHistory(Boolean(res.data.has_more));
      if (page.length) {
        setOlderMessages((prev) => {
          const ids = new Set(prev.map((m) => m.id));
          const extra = page.filter((m) => !ids.has(m.id));
          return [...extra, ...prev];
        });
        requestAnimationFrame(() => {
          const el = messagesContainerRef.current;
          if (!el) return;
          el.scrollTop = prevTop + (el.scrollHeight - prevHeight);
        });
      }
    } catch {
      toast.error('Não foi possível carregar o histórico');
    } finally {
      loadingOlderRef.current = false;
      setLoadingOlder(false);
    }
  }, [
    selectedConversation,
    selectedInstanceId,
    hasMoreHistory,
    messages,
  ]);

  // Restaura histórico completo automaticamente (ex.: conversas com 600+ msgs)
  useEffect(() => {
    if (!selectedConversation || !hasMoreHistory || loadingOlder) return;
    if (!messages.length) return;
    const timer = window.setTimeout(() => {
      void loadOlderMessages();
    }, 250);
    return () => window.clearTimeout(timer);
  }, [
    selectedConversation,
    hasMoreHistory,
    loadingOlder,
    messages.length,
    loadOlderMessages,
  ]);

  const scrollMessagesToBottom = useCallback((behavior: ScrollBehavior = 'auto') => {
    const container = messagesContainerRef.current;
    if (container) {
      if (behavior === 'smooth') {
        container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' });
      } else {
        container.scrollTop = container.scrollHeight;
      }
      return;
    }
    messagesEndRef.current?.scrollIntoView({ behavior, block: 'end' });
  }, []);

  // Ao trocar de conversa, sempre começa na última mensagem
  useEffect(() => {
    stickToBottomRef.current = true;
    if (!selectedConversation) return;
    const id = window.requestAnimationFrame(() => scrollMessagesToBottom('auto'));
    return () => window.cancelAnimationFrame(id);
  }, [selectedConversation, scrollMessagesToBottom]);

  // Após carregar / receber mensagens, mantém o fim se o usuário não subiu o histórico
  useEffect(() => {
    if (!selectedConversation || !messages?.length) return;
    if (!stickToBottomRef.current) return;
    const id = window.requestAnimationFrame(() => {
      scrollMessagesToBottom('auto');
      // Segunda passada: imagens/mídia podem alterar a altura após o 1º paint
      window.setTimeout(() => {
        if (stickToBottomRef.current) scrollMessagesToBottom('auto');
      }, 50);
    });
    return () => window.cancelAnimationFrame(id);
  }, [messages, selectedConversation, scrollMessagesToBottom]);

  const sendMutation = useMutation({
    mutationFn: (data: SendMessagePayload & { instance_id?: string }) =>
      api.post('/whatsapp/messages/send', data),
    onSuccess: (response) => {
      setMessageText('');
      stickToBottomRef.current = true;
      const created = response.data?.data as Message | undefined;
      if (created?.id && selectedInstanceId && selectedConversation) {
        queryClient.setQueryData<Message[]>(
          ['whatsapp-messages', selectedInstanceId, selectedConversation],
          (old) => {
            if (!old?.length) return created ? [created] : old;
            if (old.some((m) => m.id === created.id)) return old;
            return [...old, created];
          }
        );
      }
      queryClient.invalidateQueries({
        queryKey: ['whatsapp-messages', selectedInstanceId, selectedConversation],
      });
      if (selectedInstanceId) {
        queryClient.invalidateQueries({ queryKey: ['whatsapp-conversations', selectedInstanceId] });
      }
      window.requestAnimationFrame(() => scrollMessagesToBottom('auto'));
      if (response.data?.data?.slash_command) {
        toast.success('Automação de boas-vindas iniciada para este contato');
      }
    },
    onError: (err: { response?: { data?: { error?: string } } }) => {
      toast.error(err.response?.data?.error || 'Erro ao enviar mensagem', { duration: 12000 });
    },
  });

  const startApprovalMutation = useMutation({
    mutationFn: (conversationId: string) =>
      api.post(`/whatsapp/conversations/${conversationId}/trigger-approval`, {
        instance_id: selectedInstanceId,
      }),
    onSuccess: (_res, conversationId) => {
      toast.success('Fluxo de aprovação iniciado');
      queryClient.invalidateQueries({
        queryKey: ['whatsapp-messages', selectedInstanceId, conversationId],
      });
      queryClient.invalidateQueries({
        queryKey: ['conversation-flow-session', selectedInstanceId, conversationId],
      });
      if (selectedInstanceId) {
        queryClient.invalidateQueries({ queryKey: ['whatsapp-conversations', selectedInstanceId] });
      }
    },
    onError: (err: { response?: { data?: { error?: string } } }) => {
      toast.error(err.response?.data?.error || 'Erro ao iniciar aprovação', { duration: 12000 });
    },
  });

  const startRejectionMutation = useMutation({
    mutationFn: (conversationId: string) =>
      api.post(`/whatsapp/conversations/${conversationId}/trigger-rejection`, {
        instance_id: selectedInstanceId,
      }),
    onSuccess: (_res, conversationId) => {
      toast.success('Mensagem de crédito reprovado enviada');
      queryClient.invalidateQueries({
        queryKey: ['whatsapp-messages', selectedInstanceId, conversationId],
      });
      queryClient.invalidateQueries({
        queryKey: ['conversation-flow-session', selectedInstanceId, conversationId],
      });
      if (selectedInstanceId) {
        queryClient.invalidateQueries({ queryKey: ['whatsapp-conversations', selectedInstanceId] });
      }
    },
    onError: (err: { response?: { data?: { error?: string } } }) => {
      toast.error(err.response?.data?.error || 'Erro ao enviar reprovação', { duration: 12000 });
    },
  });

  const analyzeCreditMutation = useMutation({
    mutationFn: (conversationId: string) =>
      api.post(
        `/whatsapp/conversations/${conversationId}/analyze-credit`,
        { instance_id: selectedInstanceId },
        { timeout: 300_000 }
      ),
    onSuccess: (res) => {
      setCreditAnalysis(res.data.data as CreditAnalysisData);
      toast.success('Análise concluída');
    },
    onError: (err: { response?: { data?: { error?: string } }; message?: string }) => {
      toast.error(err.response?.data?.error || err.message || 'Erro na análise Ollama', {
        duration: 12000,
      });
      setCreditAnalysisOpen(false);
      setCreditAnalysis(null);
    },
  });

  const createInstanceMutation = useMutation({
    mutationFn: (data: { name: string; instance_name: string }) =>
      api.post('/whatsapp/instances', data),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['whatsapp-instances'] });
      setShowInstanceForm(false);
      setInstanceName('');
      setInstanceSlug('');
      if (res.data.data?.qr_code) setQrCode(res.data.data.qr_code);
      toast.success('Instância criada! Escaneie o QR Code.');
    },
    onError: (err: { response?: { data?: { error?: string } } }) =>
      toast.error(err.response?.data?.error || 'Erro ao criar instância'),
  });

  const refreshQrMutation = useMutation({
    mutationFn: (id: string) => api.get(`/whatsapp/instances/${id}/qrcode`),
    onSuccess: (res) => {
      setReconnectPrompt(null);
      if (res.data.data?.qr_code) {
        setQrCode(res.data.data.qr_code);
        toast.success('QR Code gerado! Escaneie no celular.');
      } else {
        toast.error('Não foi possível obter o QR Code. Tente novamente.');
      }
      queryClient.invalidateQueries({ queryKey: ['whatsapp-instances'] });
    },
    onError: (err: { response?: { data?: { error?: string } } }) => {
      setReconnectPrompt(null);
      toast.error(err.response?.data?.error || 'Erro ao gerar QR Code');
    },
  });

  const deleteInstanceMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/whatsapp/instances/${id}`),
    onSuccess: (res, deletedId) => {
      queryClient.invalidateQueries({ queryKey: ['whatsapp-instances'] });
      if (selectedInstanceId === deletedId) {
        setSelectedInstanceId(null);
        setSelectedConversation(null);
        queryClient.removeQueries({ queryKey: ['whatsapp-conversations', deletedId] });
      }
      setDeletePrompt(null);
      setShowMenu(false);
      const cloudUnlinked = Boolean(res.data?.data?.cloud_unlinked);
      toast.success(
        res.data?.data?.datacrazy_unlinked
          ? 'Conexão Datacrazy excluída deste workspace'
          : cloudUnlinked
            ? 'Cloud API removida deste workspace'
            : 'Conexão excluída com sucesso'
      );
    },
    onError: (err: { response?: { data?: { error?: string } } }) =>
      toast.error(err.response?.data?.error || 'Erro ao excluir conexão'),
  });

  const restoreCloudMutation = useMutation({
    mutationFn: () => api.post('/whatsapp/instances/restore-cloud'),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['whatsapp-instances'] });
      setShowMenu(false);
      toast.success('Cloud API restaurada');
    },
    onError: (err: { response?: { data?: { error?: string } } }) =>
      toast.error(err.response?.data?.error || 'Erro ao restaurar Cloud API'),
  });

  const deleteConversationMutation = useMutation({
    mutationFn: (conversationId: string) =>
      api.delete(`/whatsapp/conversations/${conversationId}`, {
        params: selectedInstanceId ? { instance_id: selectedInstanceId } : undefined,
      }),
    onSuccess: (_res, conversationId) => {
      queryClient.setQueryData(
        ['whatsapp-conversations', selectedInstanceId],
        (old: Conversation[] | undefined) => old?.filter((c) => c.id !== conversationId) ?? []
      );
      queryClient.removeQueries({ queryKey: ['whatsapp-messages', conversationId] });
      if (selectedConversation === conversationId) {
        setSelectedConversation(null);
      }
      setDeleteConversationPrompt(null);
      toast.success('Conversa excluída');
    },
    onError: (err: { response?: { data?: { error?: string } } }) =>
      toast.error(err.response?.data?.error || 'Erro ao excluir conversa'),
  });

  const isDisconnected = (inst: WhatsAppInstance) => inst.status !== 'connected';

  const promptReconnect = (inst: WhatsAppInstance) => {
    setShowMenu(false);
    setReconnectPrompt(inst);
  };

  const confirmReconnect = () => {
    if (!reconnectPrompt || refreshQrMutation.isPending) return;
    refreshQrMutation.mutate(reconnectPrompt.id);
  };

  const promptDelete = (inst: WhatsAppInstance) => {
    setShowMenu(false);
    setDeletePrompt(inst);
  };

  const confirmDelete = () => {
    if (!deletePrompt || deleteInstanceMutation.isPending) return;
    deleteInstanceMutation.mutate(deletePrompt.id);
  };

  const canManageInstances = isAdmin;

  const instanceConversations =
    conversations?.filter((c) => c.instance_id === selectedInstanceId) ?? [];

  const filteredConversations = [...instanceConversations]
    .filter((c) => {
      const q = search.toLowerCase();
      const matchesSearch =
        !search ||
        c.contact_name?.toLowerCase().includes(q) ||
        c.client_name?.toLowerCase().includes(q) ||
        c.avalista_name?.toLowerCase().includes(q) ||
        c.emergency_contact_name?.toLowerCase().includes(q) ||
        c.contact_phone?.includes(search);

      if (!matchesSearch) return false;

      const awaiting = isAwaitingAttendant(c.status);
      if (listTab === 'attendant') return awaiting;
      return !awaiting;
    })
    .sort((a, b) => {
      const ta = a.last_message_at ? new Date(a.last_message_at).getTime() : 0;
      const tb = b.last_message_at ? new Date(b.last_message_at).getTime() : 0;
      return tb - ta;
    });

  const attendantQueueCount =
    instanceConversations.filter((c) => isAwaitingAttendant(c.status)).length;

  useEffect(() => {
    if (!selectedConversation || !selectedInstanceId) return;
    const conv = instanceConversations.find((c) => c.id === selectedConversation);
    if (!conv) {
      setSelectedConversation(null);
      return;
    }
    const awaiting = isAwaitingAttendant(conv.status);
    if (listTab === 'attendant' && !awaiting) setSelectedConversation(null);
    if (listTab === 'chats' && awaiting) setSelectedConversation(null);
  }, [listTab, selectedConversation, selectedInstanceId, instanceConversations]);

  const handleSelectInstance = (instanceId: string) => {
    setSelectedInstanceId(instanceId);
    setSelectedConversation(null);
    setMessageText('');
    setCrmDialogConv(null);
    setTagsDialogConv(null);
    setRibbonDrop(null);
    setShowTemplates(false);
    setShowQuickMessages(false);
    setShowInstancePicker(false);
    setShowMenu(false);
  };

  const instanceChannelSuffix = (inst: WhatsAppInstance) => {
    if (inst.integration_type === 'whatsapp-cloud') return 'Cloud API';
    if (inst.integration_type === 'datacrazy') return 'Datacrazy';
    return null;
  };

  const selectedConv = instanceConversations.find((c) => c.id === selectedConversation);
  const selectedAwaitingAttendant = isAwaitingAttendant(selectedConv?.status);
  const connectedInstance = selectedInstance?.status === 'connected' ? selectedInstance : undefined;
  const connectedInstances = instances?.filter((i) => i.status === 'connected') || [];
  const isCloudInstance = selectedInstance?.integration_type === 'whatsapp-cloud';
  const supportsTemplates = Boolean(isCloudInstance || isDatacrazyInstance);
  const cloudHealthError = selectedInstance?.settings?.cloud_health?.ok === false
    ? selectedInstance.settings.cloud_health.error
    : undefined;

  const handleSendPayload = (payload: Omit<SendMessagePayload, 'conversation_id'>) => {
    if (!selectedConversation || !selectedInstanceId) return;
    sendMutation.mutate({
      conversation_id: selectedConversation,
      instance_id: selectedInstanceId,
      ...payload,
    });
  };

  return (
    <div className="whatsapp-theme flex h-full min-h-0 flex-col bg-[#d1d7db] dark:bg-[#222e35]">
      {tenant && (
        <div className="shrink-0 border-b border-[#e9edef] bg-white px-4 py-2 text-xs text-[#667781] dark:border-[#2a3942] dark:bg-[#111b21] dark:text-[#8696a0]">
          Empresa ativa: <span className="font-medium text-[#111b21] dark:text-[#e9edef]">{tenant.name}</span>
          {' '}— cada conexão WhatsApp exibe apenas suas próprias conversas.
        </div>
      )}
      {connectedInstances.length === 0 && (
        <div className="shrink-0 border-b border-red-500/30 bg-red-500/10 px-4 py-2 text-sm text-red-800 dark:text-red-200">
          Nenhuma instância WhatsApp conectada para seu usuário. Use o workspace NEXUS com login de administrador.
        </div>
      )}
      {cloudHealthError && (
        <div className="shrink-0 border-b border-amber-500/40 bg-amber-500/15 px-4 py-2 text-sm text-amber-900 dark:text-amber-100">
          {cloudHealthError}
        </div>
      )}
      <div className="flex h-full min-h-0 w-full flex-1">
        {/* Painel esquerdo — lista de conversas */}
        <div
          className={cn(
            'flex w-full flex-col bg-white dark:bg-[#111b21] lg:w-[420px] lg:max-w-[40%] lg:shrink-0',
            'border-r border-[#e9edef] dark:border-[#2a3942]',
            selectedConversation && 'hidden lg:flex'
          )}
        >
          {/* Header */}
          <div className="flex shrink-0 flex-col bg-[#f0f2f5] dark:bg-[#202c33]">
            <div className="flex items-center justify-between px-4 py-[10px]">
            <WhatsAppAvatar name={user?.name || 'U'} size="md" />
            <div className="flex items-center gap-1 text-[#54656f] dark:text-[#aebac1]">
              <button
                type="button"
                title="Atualizar conversas"
                disabled={refreshConversationsMutation.isPending}
                onClick={() => refreshConversationsMutation.mutate()}
                className="rounded-full p-2 hover:bg-[#d1d7db] dark:hover:bg-[#2a3942] disabled:opacity-50"
              >
                <RefreshCw className={cn(
                  'h-5 w-5',
                  (refreshConversationsMutation.isPending || isFetchingConversations) && 'animate-spin'
                )} />
              </button>
              {isAdmin && (
              <button
                type="button"
                title="Nova conexão"
                onClick={() => setShowInstanceForm(true)}
                className="rounded-full p-2 hover:bg-[#d1d7db] dark:hover:bg-[#2a3942]"
              >
                <MessageCircle className="h-5 w-5" />
              </button>
              )}
              <div className="relative">
                <button
                  type="button"
                  title="Menu"
                  onClick={() => setShowMenu((v) => !v)}
                  className="rounded-full p-2 hover:bg-[#d1d7db] dark:hover:bg-[#2a3942]"
                >
                  <MoreVertical className="h-5 w-5" />
                </button>
                {showMenu && (
                  <>
                    <div className="fixed inset-0 z-10" onClick={() => setShowMenu(false)} />
                    <div className="absolute right-0 top-full z-20 mt-1 w-64 rounded-lg bg-white py-2 shadow-lg dark:bg-[#233138]">
                      <p className="px-4 py-2 text-xs font-semibold uppercase tracking-wide text-[#667781] dark:text-[#8696a0]">
                        Conexões
                      </p>
                      {instances?.length === 0 && (
                        <p className="px-4 py-2 text-sm text-[#667781]">Nenhuma conexão</p>
                      )}
                      {instances?.map((inst) => (
                        <div
                          key={inst.id}
                          className="flex items-center gap-1 px-2 py-1 hover:bg-[#f5f6f6] dark:hover:bg-[#2a3942]"
                        >
                          <button
                            type="button"
                            className="flex min-w-0 flex-1 items-center gap-3 px-2 py-1 text-left text-sm"
                            onClick={() => {
                              if (isDisconnected(inst)) promptReconnect(inst);
                              else handleSelectInstance(inst.id);
                            }}
                          >
                            {inst.status === 'connected'
                              ? <Wifi className="h-4 w-4 shrink-0 text-[#25d366]" />
                              : <WifiOff className="h-4 w-4 shrink-0 text-[#ea0038]" />}
                            <div className="min-w-0 flex-1">
                              <p className="truncate font-medium text-[#111b21] dark:text-[#e9edef]">{inst.name}</p>
                              <p className="text-xs capitalize text-[#667781] dark:text-[#8696a0]">
                                {inst.status.replace('_', ' ')}
                                {inst.phone_number && ` · ${formatPhoneBr(inst.phone_number)}`}
                                {inst.integration_type === 'whatsapp-cloud' && ' · Cloud API'}
                                {inst.integration_type === 'datacrazy' && ' · Datacrazy'}
                                {inst.admin_only && ' · Admin'}
                                {inst.settings?.cloud_health?.ok === false && ' · ⚠ Token Meta'}
                              </p>
                              {inst.settings?.cloud_health?.ok === false && (
                                <p className="mt-0.5 text-[10px] leading-tight text-amber-600 dark:text-amber-400">
                                  {inst.settings.cloud_health.error}
                                </p>
                              )}
                            </div>
                            {inst.status === 'qr_code' && <QrCode className="h-4 w-4 shrink-0 text-[#667781]" />}
                          </button>
                          {canManageInstances && (
                            <button
                              type="button"
                              title="Excluir conexão"
                              onClick={() => promptDelete(inst)}
                              className="shrink-0 rounded-full p-2 text-[#667781] hover:bg-red-100 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      ))}
                      {isAdmin && (
                      <>
                      <div className="my-1 border-t border-[#e9edef] dark:border-[#2a3942]" />
                      {!instances?.some((i) => i.integration_type === 'whatsapp-cloud') &&
                        canRestoreCloud && (
                        <button
                          type="button"
                          className="flex w-full items-center gap-3 px-4 py-2 text-sm hover:bg-[#f5f6f6] dark:hover:bg-[#2a3942]"
                          disabled={restoreCloudMutation.isPending}
                          onClick={() => restoreCloudMutation.mutate()}
                        >
                          <Wifi className="h-4 w-4" />
                          {restoreCloudMutation.isPending ? 'Restaurando…' : 'Restaurar Cloud API'}
                        </button>
                      )}
                      {canLinkDatacrazy && (
                        <button
                          type="button"
                          className="flex w-full items-center gap-3 px-4 py-2 text-sm hover:bg-[#f5f6f6] dark:hover:bg-[#2a3942]"
                          onClick={() => {
                            setShowMenu(false);
                            navigate('/settings');
                          }}
                        >
                          <Settings className="h-4 w-4" />
                          Conexões Datacrazy
                        </button>
                      )}
                      <button
                        type="button"
                        className="flex w-full items-center gap-3 px-4 py-2 text-sm hover:bg-[#f5f6f6] dark:hover:bg-[#2a3942]"
                        onClick={() => { setShowInstanceForm(true); setShowMenu(false); }}
                      >
                        <Plus className="h-4 w-4" />
                        Nova conexão
                      </button>
                      </>
                      )}
                    </div>
                  </>
                )}
              </div>
            </div>
            </div>
            {instances && instances.length > 0 && (
              <div className="relative border-t border-[#e9edef] px-3 py-2 dark:border-[#2a3942]">
                <button
                  type="button"
                  onClick={() => setShowInstancePicker((v) => !v)}
                  className="flex w-full items-center gap-3 rounded-lg bg-white px-3 py-2.5 text-left shadow-sm transition-colors hover:bg-[#f8f9fa] dark:bg-[#2a3942] dark:hover:bg-[#334049]"
                >
                  {selectedInstance?.status === 'connected' ? (
                    <Wifi className="h-4 w-4 shrink-0 text-[#25d366]" />
                  ) : (
                    <WifiOff className="h-4 w-4 shrink-0 text-[#ea0038]" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-[#111b21] dark:text-[#e9edef]">
                      {selectedInstance?.name || 'Selecionar conexão'}
                    </p>
                    <p className="truncate text-[11px] text-[#667781] dark:text-[#8696a0]">
                      {selectedInstance
                        ? [
                            selectedInstance.phone_number
                              ? formatPhoneBr(selectedInstance.phone_number)
                              : selectedInstance.instance_name,
                            instanceChannelSuffix(selectedInstance),
                          ]
                            .filter(Boolean)
                            .join(' · ')
                        : 'Nenhuma conexão selecionada'}
                    </p>
                  </div>
                  <ChevronDown
                    className={cn(
                      'h-4 w-4 shrink-0 text-[#667781] transition-transform dark:text-[#8696a0]',
                      showInstancePicker && 'rotate-180'
                    )}
                  />
                </button>
                {showInstancePicker && (
                  <>
                    <div
                      className="fixed inset-0 z-10"
                      onClick={() => setShowInstancePicker(false)}
                    />
                    <div className="absolute left-3 right-3 top-full z-20 mt-1 max-h-72 overflow-y-auto rounded-lg bg-white py-1 shadow-lg dark:bg-[#233138]">
                      {instances.map((inst) => {
                        const isActive = inst.id === selectedInstanceId;
                        const channel = instanceChannelSuffix(inst);
                        return (
                          <button
                            key={inst.id}
                            type="button"
                            onClick={() => {
                              if (isDisconnected(inst)) {
                                setShowInstancePicker(false);
                                promptReconnect(inst);
                              } else {
                                handleSelectInstance(inst.id);
                              }
                            }}
                            className={cn(
                              'flex w-full items-center gap-3 px-3 py-2.5 text-left text-sm hover:bg-[#f5f6f6] dark:hover:bg-[#2a3942]',
                              isActive && 'bg-[#e7fce3] dark:bg-[#005c4b]/30'
                            )}
                          >
                            {inst.status === 'connected' ? (
                              <Wifi className="h-4 w-4 shrink-0 text-[#25d366]" />
                            ) : (
                              <WifiOff className="h-4 w-4 shrink-0 text-[#ea0038]" />
                            )}
                            <div className="min-w-0 flex-1">
                              <p className="truncate font-medium text-[#111b21] dark:text-[#e9edef]">
                                {inst.name}
                              </p>
                              <p className="truncate text-xs text-[#667781] dark:text-[#8696a0]">
                                {[
                                  inst.phone_number
                                    ? formatPhoneBr(inst.phone_number)
                                    : inst.instance_name,
                                  channel,
                                  inst.status.replace('_', ' '),
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </p>
                            </div>
                            {canManageInstances && (
                              <span
                                role="button"
                                title="Excluir conexão"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setShowInstancePicker(false);
                                  promptDelete(inst);
                                }}
                                className="shrink-0 rounded-full p-1.5 text-[#667781] hover:bg-red-100 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            )}
          </div>

          {/* Abas: conversas / fila de atendimento */}
          <div className="flex shrink-0 gap-1 border-b border-[#e9edef] bg-white px-2 py-2 dark:border-[#2a3942] dark:bg-[#111b21]">
            <button
              type="button"
              onClick={() => setListTab('chats')}
              className={cn(
                'flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                listTab === 'chats'
                  ? 'bg-[#f0f2f5] text-[#111b21] dark:bg-[#2a3942] dark:text-[#e9edef]'
                  : 'text-[#667781] hover:bg-[#f5f6f6] dark:text-[#8696a0] dark:hover:bg-[#202c33]'
              )}
            >
              <MessageCircle className="h-4 w-4" />
              Conversas
            </button>
            <button
              type="button"
              onClick={() => setListTab('attendant')}
              className={cn(
                'relative flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                listTab === 'attendant'
                  ? 'bg-orange-100 text-orange-900 dark:bg-orange-950/60 dark:text-orange-100'
                  : 'text-[#667781] hover:bg-orange-50 dark:text-[#8696a0] dark:hover:bg-orange-950/30'
              )}
            >
              <Headphones className="h-4 w-4" />
              Atendimento
              {attendantQueueCount > 0 && (
                <span className="ml-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-orange-500 px-1.5 text-[11px] font-semibold text-white">
                  {attendantQueueCount > 99 ? '99+' : attendantQueueCount}
                </span>
              )}
            </button>
          </div>

          {/* Busca */}
          <div className="shrink-0 bg-white px-3 py-2 dark:bg-[#111b21]">
            <div className="relative">
              <Search className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[#54656f] dark:text-[#8696a0]" />
              <input
                type="text"
                placeholder="Pesquisar nome, avalista, emergência..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full rounded-lg bg-[#f0f2f5] py-[7px] pl-12 pr-4 text-[14px] text-[#111b21] placeholder:text-[#667781] outline-none dark:bg-[#202c33] dark:text-[#e9edef] dark:placeholder:text-[#8696a0]"
              />
            </div>
          </div>

          {/* Lista */}
          <div className="min-h-0 flex-1 overflow-y-auto bg-white dark:bg-[#111b21]">
            {filteredConversations?.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
                <div className={cn(
                  'mb-4 flex h-16 w-16 items-center justify-center rounded-full',
                  listTab === 'attendant'
                    ? 'bg-orange-100 dark:bg-orange-950/50'
                    : 'bg-[#f0f2f5] dark:bg-[#202c33]'
                )}>
                  {listTab === 'attendant'
                    ? <Headphones className="h-8 w-8 text-orange-500" />
                    : <MessageCircle className="h-8 w-8 text-[#8696a0]" />}
                </div>
                <p className="text-sm text-[#667781] dark:text-[#8696a0]">
                  {listTab === 'attendant'
                    ? 'Nenhum cliente aguardando atendente humano nesta conexão'
                    : selectedInstance
                      ? `Nenhuma conversa em ${selectedInstance.name} — aguardando mensagens dos clientes`
                      : 'Selecione uma conexão para ver as conversas'}
                </p>
              </div>
            ) : (
              filteredConversations?.map((conv) => (
                <ConversationListItem
                  key={conv.id}
                  conversation={conv}
                  isSelected={selectedConversation === conv.id}
                  onSelect={() => selectConversation(conv.id)}
                  onCrmOpen={() => setCrmDialogConv(conv)}
                  onRibbonDrop={setRibbonDrop}
                  onTagsOpen={() => setTagsDialogConv(conv)}
                />
              ))
            )}
          </div>
        </div>

        {/* Painel direito — chat */}
        <div
          className={cn(
            'flex min-h-0 flex-1 flex-col',
            selectedAwaitingAttendant ? 'whatsapp-chat-bg-attendant' : 'whatsapp-chat-bg',
            !selectedConversation && 'hidden lg:flex'
          )}
        >
          {selectedConversation && selectedConv ? (
            <>
              <ChatHeaderDropZone
                conversation={selectedConv}
                onCrmOpen={() => setCrmDialogConv(selectedConv)}
                onRibbonDrop={setRibbonDrop}
                onTagsOpen={() => setTagsDialogConv(selectedConv)}
                onDelete={() => setDeleteConversationPrompt(selectedConv)}
                deleting={deleteConversationMutation.isPending}
              >
                <button
                  type="button"
                  className="shrink-0 rounded-full p-2 text-[#54656f] hover:bg-[#d1d7db] dark:text-[#aebac1] dark:hover:bg-[#2a3942] lg:hidden"
                  onClick={() => setSelectedConversation(null)}
                >
                  <ArrowLeft className="h-5 w-5" />
                </button>
              </ChatHeaderDropZone>

              {/* Mensagens */}
              <div
                ref={messagesContainerRef}
                onScroll={() => {
                  const el = messagesContainerRef.current;
                  if (!el) return;
                  const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
                  stickToBottomRef.current = distanceFromBottom < 120;
                  if (el.scrollTop < 80 && hasMoreHistory && !loadingOlderRef.current) {
                    void loadOlderMessages();
                  }
                }}
                className={cn(
                  'min-h-0 flex-1 overflow-y-auto px-2 py-2 sm:px-3',
                  selectedAwaitingAttendant ? 'whatsapp-chat-bg-attendant' : 'whatsapp-chat-bg'
                )}
              >
                <div className="flex flex-col gap-0.5">
                  {(hasMoreHistory || loadingOlder) && (
                    <div className="flex justify-center py-2">
                      <button
                        type="button"
                        onClick={() => void loadOlderMessages()}
                        disabled={loadingOlder}
                        className="inline-flex items-center gap-1.5 rounded-full bg-white/90 px-3 py-1 text-[11px] font-medium text-[#54656f] shadow-sm hover:bg-white disabled:opacity-60 dark:bg-[#202c33] dark:text-[#aebac1]"
                      >
                        {loadingOlder ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5 rotate-180" />
                        )}
                        {loadingOlder ? 'Carregando histórico…' : 'Carregar mensagens antigas'}
                      </button>
                    </div>
                  )}
                  {(messages
                    ? [...messages].filter((msg, idx, arr) => {
                        if (!msg.external_id) return true;
                        return arr.findIndex((m) => m.external_id === msg.external_id) === idx;
                      })
                    : []
                  ).map((msg) => (
                    <MessageBubble key={msg.id} message={msg} />
                  ))}
                  <div ref={messagesEndRef} aria-hidden className="h-px w-full shrink-0" />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 border-t border-[#e9edef] bg-[#f0f2f5] px-3 py-1.5 dark:border-[#2a3942] dark:bg-[#202c33]">
                {supportsTemplates ? (
                  <button
                    type="button"
                    onClick={() => {
                      setShowTemplates((v) => !v);
                      setShowQuickMessages(false);
                      setShowPixKeys(false);
                    }}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors',
                      showTemplates
                        ? 'bg-[#00a884] text-white'
                        : 'bg-white text-[#00a884] hover:bg-[#e7fce3] dark:bg-[#2a3942] dark:hover:bg-[#005c4b]/40'
                    )}
                  >
                    <Zap className="h-3.5 w-3.5" />
                    Templates
                  </button>
                ) : (
                  <span className="text-[11px] text-[#667781] dark:text-[#8696a0]">
                    Mensagens livres via Evolution
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setShowQuickMessages((v) => !v);
                    setShowTemplates(false);
                    setShowPixKeys(false);
                  }}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors',
                    showQuickMessages
                      ? 'bg-[#00a884] text-white'
                      : 'bg-white text-[#00a884] hover:bg-[#e7fce3] dark:bg-[#2a3942] dark:hover:bg-[#005c4b]/40'
                  )}
                >
                  <MessageSquareText className="h-3.5 w-3.5" />
                  M. Rápidas
                </button>
                <ConversationFlowControls
                  conversationId={selectedConversation}
                  instanceId={selectedInstanceId}
                />
                <button
                  type="button"
                  title="Analisar conversa e documentos com Ollama"
                  disabled={!selectedConversation || analyzeCreditMutation.isPending}
                  onClick={() => {
                    if (!selectedConversation) return;
                    setCreditAnalysis(null);
                    setCreditAnalysisOpen(true);
                    analyzeCreditMutation.mutate(selectedConversation);
                  }}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors border',
                    analyzeCreditMutation.isPending
                      ? 'border-violet-700 bg-violet-700 text-white'
                      : 'border-violet-500 bg-violet-600 text-white hover:bg-violet-700 shadow-sm',
                    (!selectedConversation || analyzeCreditMutation.isPending) && 'opacity-70'
                  )}
                >
                  {analyzeCreditMutation.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  Analisar
                </button>
                <button
                  type="button"
                  title="Iniciar fluxo de aprovação de crédito"
                  disabled={!selectedConversation || startApprovalMutation.isPending}
                  onClick={() => {
                    if (!selectedConversation) return;
                    startApprovalMutation.mutate(selectedConversation);
                  }}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors',
                    startApprovalMutation.isPending
                      ? 'bg-[#00a884] text-white'
                      : 'bg-white text-[#00a884] hover:bg-[#e7fce3] dark:bg-[#2a3942] dark:hover:bg-[#005c4b]/40',
                    (!selectedConversation || startApprovalMutation.isPending) && 'opacity-70'
                  )}
                >
                  {startApprovalMutation.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Play className="h-3.5 w-3.5 fill-current" />
                  )}
                  Aprovar
                </button>
                <button
                  type="button"
                  title="Enviar mensagem de crédito reprovado"
                  disabled={!selectedConversation || startRejectionMutation.isPending}
                  onClick={() => {
                    if (!selectedConversation) return;
                    startRejectionMutation.mutate(selectedConversation);
                  }}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors',
                    startRejectionMutation.isPending
                      ? 'bg-red-500 text-white'
                      : 'bg-white text-red-600 hover:bg-red-50 dark:bg-[#2a3942] dark:text-red-400 dark:hover:bg-red-950/40',
                    (!selectedConversation || startRejectionMutation.isPending) && 'opacity-70'
                  )}
                >
                  {startRejectionMutation.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <XCircle className="h-3.5 w-3.5" />
                  )}
                  Reprovar
                </button>
                <button
                  type="button"
                  title="Enviar chave PIX ao cliente"
                  disabled={!selectedConversation}
                  onClick={() => {
                    setShowPixKeys((v) => !v);
                    setShowTemplates(false);
                    setShowQuickMessages(false);
                  }}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors',
                    showPixKeys
                      ? 'bg-[#00a884] text-white'
                      : 'bg-white text-[#00a884] hover:bg-[#e7fce3] dark:bg-[#2a3942] dark:hover:bg-[#005c4b]/40',
                    !selectedConversation && 'opacity-70'
                  )}
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  Chaves Pix
                </button>
              </div>

              <WhatsAppChatInput
                messageText={messageText}
                onMessageTextChange={setMessageText}
                onSend={handleSendPayload}
                sending={sendMutation.isPending}
              />
            </>
          ) : (
            /* Estado vazio — igual WhatsApp Web */
            <div className="flex h-full flex-col items-center justify-center border-b-[6px] border-[#00a884] dark:border-[#00a884]">
              <div className="max-w-[560px] px-8 text-center">
                <WhatsAppLogo className="mx-auto mb-8 h-[240px] w-[240px] opacity-90" />
                <h2 className="mb-3 text-[32px] font-light text-[#41525d] dark:text-[#e9edef]">
                  CRM Nexus WhatsApp
                </h2>
                <p className="mb-8 text-[14px] leading-[20px] text-[#667781] dark:text-[#8696a0]">
                  Cada conexão WhatsApp tem sua própria lista de conversas.
                  <br />
                  Selecione uma conexão à esquerda e aguarde mensagens dos clientes.
                </p>
                {connectedInstance && (
                  <p className="flex items-center justify-center gap-2 text-[14px] text-[#667781] dark:text-[#8696a0]">
                    <span className="inline-block h-2 w-2 rounded-full bg-[#25d366]" />
                    Conexão ativa: {connectedInstance.name}
                    {connectedInstance.integration_type === 'whatsapp-cloud' && ' (Cloud API)'}
                    {connectedInstance.integration_type === 'datacrazy' && ' (Datacrazy)'}
                    {connectedInstance.phone_number && ` · ${formatPhoneBr(connectedInstance.phone_number)}`}
                  </p>
                )}
                {!connectedInstance && selectedInstance && (
                  <button
                    type="button"
                    onClick={() => promptReconnect(selectedInstance)}
                    className="mt-4 text-[14px] text-[#00a884] hover:underline"
                  >
                    Reconectar {selectedInstance.name}
                  </button>
                )}
                {!selectedInstance && instances && instances.length > 0 && (
                  <p className="mt-4 text-[14px] text-[#667781] dark:text-[#8696a0]">
                    Escolha uma conexão na barra superior da lista de conversas.
                  </p>
                )}
                {(!instances || instances.length === 0) && (
                  <button
                    type="button"
                    onClick={() => setShowInstanceForm(true)}
                    className="mt-4 rounded-full bg-[#00a884] px-6 py-2.5 text-[14px] font-medium text-white hover:bg-[#008069]"
                  >
                    Criar primeira conexão
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        <QuickTemplatesSidebar
          open={showTemplates && supportsTemplates}
          onClose={() => setShowTemplates(false)}
          conversationId={selectedConversation}
          instanceId={selectedInstanceId}
          contactName={selectedConv?.client_name || selectedConv?.contact_name}
          enabled={supportsTemplates}
        />
        <WelcomeQuickMessagesSidebar
          open={showQuickMessages}
          onClose={() => setShowQuickMessages(false)}
          conversationId={selectedConversation}
          instanceId={selectedInstanceId}
          contactName={selectedConv?.client_name || selectedConv?.contact_name}
          instanceName={selectedInstance?.name}
          instanceInternalName={selectedInstance?.instance_name}
          instancePhone={selectedInstance?.phone_number}
        />
        <PixKeysSidebar
          open={showPixKeys}
          onClose={() => setShowPixKeys(false)}
          conversationId={selectedConversation}
          instanceId={selectedInstanceId}
        />
      </div>

      {/* Modal — nova conexão */}
      {showInstanceForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-lg bg-white p-6 shadow-xl dark:bg-[#233138]">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-lg font-medium text-[#111b21] dark:text-[#e9edef]">Nova conexão WhatsApp</h3>
              <button type="button" onClick={() => setShowInstanceForm(false)} className="text-[#667781] hover:text-[#111b21]">
                <X className="h-5 w-5" />
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                createInstanceMutation.mutate({ name: instanceName, instance_name: instanceSlug });
              }}
              className="space-y-4"
            >
              <div>
                <label className="mb-1 block text-sm text-[#667781] dark:text-[#8696a0]">Nome da conexão</label>
                <input
                  value={instanceName}
                  onChange={(e) => setInstanceName(e.target.value)}
                  required
                  placeholder="Atendimento Principal"
                  className="w-full rounded-lg border border-[#e9edef] bg-white px-3 py-2 text-sm outline-none focus:border-[#00a884] dark:border-[#2a3942] dark:bg-[#2a3942] dark:text-[#e9edef]"
                />
              </div>
              <div>
                <label className="mb-1 block text-sm text-[#667781] dark:text-[#8696a0]">Identificador</label>
                <input
                  value={instanceSlug}
                  onChange={(e) => setInstanceSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
                  required
                  placeholder="atendimento-1"
                  className="w-full rounded-lg border border-[#e9edef] bg-white px-3 py-2 text-sm outline-none focus:border-[#00a884] dark:border-[#2a3942] dark:bg-[#2a3942] dark:text-[#e9edef]"
                />
              </div>
              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowInstanceForm(false)}
                  className="flex-1 rounded-lg border border-[#e9edef] py-2 text-sm hover:bg-[#f5f6f6] dark:border-[#2a3942] dark:hover:bg-[#2a3942]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={createInstanceMutation.isPending}
                  className="flex-1 rounded-lg bg-[#00a884] py-2 text-sm font-medium text-white hover:bg-[#008069] disabled:opacity-50"
                >
                  Criar
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal — confirmar novo QR Code */}
      {reconnectPrompt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-lg bg-white p-6 shadow-xl dark:bg-[#233138]">
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-medium text-[#111b21] dark:text-[#e9edef]">Reconectar WhatsApp</h3>
                <p className="mt-2 text-sm text-[#667781] dark:text-[#8696a0]">
                  A conexão <span className="font-medium text-[#111b21] dark:text-[#e9edef]">{reconnectPrompt.name}</span> está
                  desconectada. Deseja gerar um novo QR Code para reconectar?
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReconnectPrompt(null)}
                className="shrink-0 text-[#667781] hover:text-[#111b21] dark:hover:text-[#e9edef]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setReconnectPrompt(null)}
                className="flex-1 rounded-lg border border-[#e9edef] py-2.5 text-sm hover:bg-[#f5f6f6] dark:border-[#2a3942] dark:hover:bg-[#2a3942]"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={refreshQrMutation.isPending}
                onClick={confirmReconnect}
                className="flex-1 rounded-lg bg-[#00a884] py-2.5 text-sm font-medium text-white hover:bg-[#008069] disabled:opacity-50"
              >
                {refreshQrMutation.isPending ? 'Gerando...' : 'Gerar QR Code'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal — confirmar exclusão */}
      {deletePrompt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-lg bg-white p-6 shadow-xl dark:bg-[#233138]">
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-medium text-[#111b21] dark:text-[#e9edef]">Excluir conexão</h3>
                <p className="mt-2 text-sm text-[#667781] dark:text-[#8696a0]">
                  Tem certeza que deseja excluir a conexão{' '}
                  <span className="font-medium text-[#111b21] dark:text-[#e9edef]">{deletePrompt.name}</span>?
                  {deletePrompt.integration_type === 'whatsapp-cloud'
                    ? ' A Cloud API será removida deste workspace (conversas locais apagadas). Você pode restaurar depois no menu.'
                    : deletePrompt.integration_type === 'datacrazy'
                      ? ' A conexão Datacrazy será desvinculada deste workspace (conversas locais apagadas). Você pode linkar de novo em Configurações.'
                      : ' Todas as conversas e mensagens desta conexão serão removidas permanentemente.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDeletePrompt(null)}
                className="shrink-0 text-[#667781] hover:text-[#111b21] dark:hover:text-[#e9edef]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setDeletePrompt(null)}
                className="flex-1 rounded-lg border border-[#e9edef] py-2.5 text-sm hover:bg-[#f5f6f6] dark:border-[#2a3942] dark:hover:bg-[#2a3942]"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={deleteInstanceMutation.isPending}
                onClick={confirmDelete}
                className="flex-1 rounded-lg bg-red-600 py-2.5 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50"
              >
                {deleteInstanceMutation.isPending ? 'Excluindo...' : 'Excluir'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal — confirmar exclusão de conversa */}
      {deleteConversationPrompt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-lg bg-white p-6 shadow-xl dark:bg-[#233138]">
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-medium text-[#111b21] dark:text-[#e9edef]">
                  Excluir conversa
                </h3>
                <p className="mt-2 text-sm text-[#667781] dark:text-[#8696a0]">
                  Tem certeza que deseja excluir a conversa com{' '}
                  <span className="font-medium text-[#111b21] dark:text-[#e9edef]">
                    {deleteConversationPrompt.contact_name ||
                      deleteConversationPrompt.client_name ||
                      deleteConversationPrompt.contact_phone ||
                      'este contato'}
                  </span>
                  ? As mensagens desta conversa serão ocultadas. Ela só volta se o cliente enviar uma mensagem nova.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDeleteConversationPrompt(null)}
                className="shrink-0 text-[#667781] hover:text-[#111b21] dark:hover:text-[#e9edef]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setDeleteConversationPrompt(null)}
                className="flex-1 rounded-lg border border-[#e9edef] py-2.5 text-sm hover:bg-[#f5f6f6] dark:border-[#2a3942] dark:hover:bg-[#2a3942]"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={deleteConversationMutation.isPending}
                onClick={() =>
                  deleteConversationMutation.mutate(deleteConversationPrompt.id)
                }
                className="flex-1 rounded-lg bg-red-600 py-2.5 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50"
              >
                {deleteConversationMutation.isPending ? 'Excluindo...' : 'Excluir'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal — QR Code */}
      {qrCode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-lg bg-white p-6 text-center shadow-xl dark:bg-[#233138]">
            <h3 className="mb-2 text-lg font-medium text-[#111b21] dark:text-[#e9edef]">Conectar WhatsApp</h3>
            <p className="mb-4 text-sm text-[#667781] dark:text-[#8696a0]">
              Abra o WhatsApp no celular → Dispositivos conectados → Conectar dispositivo
            </p>
            <img
              src={qrCode.startsWith('data:') ? qrCode : `data:image/png;base64,${qrCode}`}
              alt="QR Code"
              className="mx-auto mb-4 h-64 w-64"
            />
            <button
              type="button"
              onClick={() => setQrCode(null)}
              className="rounded-lg bg-[#00a884] px-6 py-2 text-sm font-medium text-white hover:bg-[#008069]"
            >
              Fechar
            </button>
          </div>
        </div>
      )}

      <CreditAnalysisDialog
        open={creditAnalysisOpen}
        loading={analyzeCreditMutation.isPending}
        analysis={creditAnalysis}
        contactLabel={
          selectedConv?.client_name ||
          selectedConv?.contact_name ||
          selectedConv?.contact_phone ||
          undefined
        }
        onClose={() => {
          setCreditAnalysisOpen(false);
          setCreditAnalysis(null);
        }}
        onApprove={() => {
          if (!selectedConversation) return;
          startApprovalMutation.mutate(selectedConversation, {
            onSuccess: () => {
              setCreditAnalysisOpen(false);
              setCreditAnalysis(null);
            },
          });
        }}
        onReject={() => {
          if (!selectedConversation) return;
          startRejectionMutation.mutate(selectedConversation, {
            onSuccess: () => {
              setCreditAnalysisOpen(false);
              setCreditAnalysis(null);
            },
          });
        }}
        approvePending={startApprovalMutation.isPending}
        rejectPending={startRejectionMutation.isPending}
      />

      <ConvertCrmDialog
        conversation={crmDialogConv}
        instanceId={selectedInstanceId}
        onClose={() => setCrmDialogConv(null)}
      />
      {tagsDialogConv && (
        <ConversationTagsDialog
          conversationId={tagsDialogConv.id}
          instanceId={selectedInstanceId}
          tags={tagsDialogConv.tags || []}
          onClose={() => setTagsDialogConv(null)}
        />
      )}
      <RibbonDropConfirmDialog
        pending={ribbonDrop}
        instanceId={selectedInstanceId}
        onClose={() => setRibbonDrop(null)}
      />
      <LeadRibbonDock />
    </div>
  );
}

function WhatsAppLogo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 303 172" className={className} aria-hidden>
      <path
        fill="#25D366"
        d="M229.565 137.985c-3.285-1.643-19.412-9.575-22.41-10.667-2.998-1.092-5.18-1.643-7.362 1.643-2.182 3.285-8.453 10.667-10.36 12.856-1.907 2.19-3.814 2.463-7.099.82-3.285-1.643-13.88-5.112-26.44-16.29-9.775-8.715-16.373-19.48-18.28-22.765-1.907-3.285-.2-5.06 1.43-6.695 1.47-1.47 3.285-3.814 4.928-5.72 1.643-1.907 2.19-3.285 3.285-5.453 1.095-2.19.547-4.11-.273-5.725-.82-1.615-7.362-17.74-10.1-24.29-2.655-6.4-5.355-5.53-7.362-5.63-1.907-.1-4.11-.12-6.312-.12s-5.725 1.365-8.72 4.11c-2.998 2.745-11.44 11.18-11.44 27.26s11.713 31.64 13.347 33.82c1.633 2.18 23.05 35.18 55.84 49.33 7.8 3.37 13.89 5.38 18.64 6.88 7.83 2.49 14.96 2.14 20.59 1.3 6.28-.94 19.412-7.93 22.14-15.58 2.73-7.65 2.73-14.22 1.907-15.58-.82-1.36-3.01-2.19-6.295-3.83z"
      />
      <path
        fill="#25D366"
        d="M257.755 44.928C230.565 17.738 194.195 2.5 155.005 2.5 74.005 2.5 7.505 69 7.505 150c0 26.4 6.9 52.1 20.1 74.8L2.505 297.5l74.2-24.5c21.6 11.8 46 18 70.9 18h.1c81 0 147.5-66.5 147.5-147.5 0-39.2-15.2-76.1-42.4-103.3l-.1-.1zM155.005 272.5h-.1c-22.4 0-44.3-6-63.4-17.4l-4.5-2.7-44 14.5 14.7-42.9-2.9-4.5c-12.5-19.9-19.1-42.9-19.1-66.5 0-69.2 56.3-125.5 125.5-125.5S280.505 80.8 280.505 150 224.205 272.5 155.005 272.5z"
        transform="scale(0.55) translate(20, -60)"
      />
    </svg>
  );
}
