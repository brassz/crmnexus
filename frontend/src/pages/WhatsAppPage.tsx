import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, QrCode, Wifi, WifiOff, Send, Search, Phone, ArrowLeft, RefreshCw } from 'lucide-react';
import { ConvertCrmDialog } from '@/components/whatsapp/ConvertCrmDialog';
import { LeadRibbonDock, RibbonDropConfirmDialog, type PendingRibbonDrop } from '@/components/whatsapp/LeadRibbonDock';
import { ConversationListItem } from '@/components/whatsapp/ConversationListItem';
import { ChatHeaderDropZone } from '@/components/whatsapp/ChatHeaderDropZone';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';

interface WhatsAppInstance {
  id: string;
  name: string;
  instance_name: string;
  phone_number?: string;
  profile_name?: string;
  status: string;
  qr_code?: string;
}

interface Conversation {
  id: string;
  contact_name?: string;
  contact_phone?: string;
  last_message_preview?: string;
  last_message_at?: string;
  unread_count: number;
  status: string;
  client_id?: string;
  is_group?: boolean;
}

interface Message {
  id: string;
  direction: 'inbound' | 'outbound';
  content?: string;
  type: string;
  created_at: string;
}

export function WhatsAppPage() {
  const [selectedConversation, setSelectedConversation] = useState<string | null>(null);
  const [messageText, setMessageText] = useState('');
  const [search, setSearch] = useState('');
  const [showInstanceForm, setShowInstanceForm] = useState(false);
  const [instanceName, setInstanceName] = useState('');
  const [instanceSlug, setInstanceSlug] = useState('');
  const [qrCode, setQrCode] = useState<string | null>(null);
  const [crmDialogConv, setCrmDialogConv] = useState<Conversation | null>(null);
  const [ribbonDrop, setRibbonDrop] = useState<PendingRibbonDrop | null>(null);
  const queryClient = useQueryClient();

  const { data: instances } = useQuery({
    queryKey: ['whatsapp-instances'],
    queryFn: () => api.get('/whatsapp/instances').then((r) => r.data.data as WhatsAppInstance[]),
  });

  const { data: conversations, isFetching: isFetchingConversations } = useQuery({
    queryKey: ['whatsapp-conversations'],
    queryFn: () => api.get('/whatsapp/conversations').then((r) => r.data.data as Conversation[]),
    refetchInterval: 15000,
  });

  const refreshConversationsMutation = useMutation({
    mutationFn: async () => {
      await api.post('/whatsapp/sync');
      return api.get('/whatsapp/conversations').then((r) => r.data.data as Conversation[]);
    },
    onSuccess: (data) => {
      queryClient.setQueryData(['whatsapp-conversations'], data);
      toast.success('Conversas atualizadas!');
    },
    onError: (err: { response?: { data?: { error?: string } } }) =>
      toast.error(err.response?.data?.error || 'Erro ao atualizar conversas'),
  });

  const { data: messages } = useQuery({
    queryKey: ['whatsapp-messages', selectedConversation],
    queryFn: () =>
      api.get(`/whatsapp/conversations/${selectedConversation}/messages`).then((r) => r.data.data as Message[]),
    enabled: !!selectedConversation,
    refetchInterval: 5000,
  });

  const sendMutation = useMutation({
    mutationFn: (data: { conversation_id: string; content: string }) =>
      api.post('/whatsapp/messages/send', data),
    onSuccess: () => {
      setMessageText('');
      queryClient.invalidateQueries({ queryKey: ['whatsapp-messages', selectedConversation] });
      queryClient.invalidateQueries({ queryKey: ['whatsapp-conversations'] });
    },
    onError: (err: { response?: { data?: { error?: string } } }) =>
      toast.error(err.response?.data?.error || 'Erro ao enviar mensagem'),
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
      if (res.data.data?.qr_code) setQrCode(res.data.data.qr_code);
    },
  });

  const filteredConversations = conversations?.filter(
    (c) =>
      !search ||
      c.contact_name?.toLowerCase().includes(search.toLowerCase()) ||
      c.contact_phone?.includes(search)
  );

  const selectedConv = conversations?.find((c) => c.id === selectedConversation);

  return (
    <div className="flex flex-col gap-4 h-[calc(100vh-3rem)] min-h-0">
      <div className="flex items-center justify-between shrink-0">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">WhatsApp</h1>
          <p className="text-muted-foreground">Central de atendimento integrada</p>
        </div>
        <Button onClick={() => setShowInstanceForm(true)}>
          <Plus className="h-4 w-4" />
          Nova Conexão
        </Button>
      </div>

      {showInstanceForm && (
        <Card className="shrink-0">
          <CardContent className="p-6">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                createInstanceMutation.mutate({ name: instanceName, instance_name: instanceSlug });
              }}
              className="flex flex-wrap gap-4 items-end"
            >
              <div className="space-y-2 flex-1 min-w-[200px]">
                <Label>Nome da conexão</Label>
                <Input value={instanceName} onChange={(e) => setInstanceName(e.target.value)} required placeholder="Atendimento Principal" />
              </div>
              <div className="space-y-2 flex-1 min-w-[200px]">
                <Label>Identificador (sem espaços)</Label>
                <Input value={instanceSlug} onChange={(e) => setInstanceSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))} required placeholder="atendimento-1" />
              </div>
              <Button type="submit" disabled={createInstanceMutation.isPending}>Criar</Button>
              <Button type="button" variant="outline" onClick={() => setShowInstanceForm(false)}>Cancelar</Button>
            </form>
          </CardContent>
        </Card>
      )}

      {qrCode && (
        <Card className="shrink-0">
          <CardContent className="p-6 flex flex-col items-center gap-4">
            <p className="font-medium">Escaneie o QR Code no WhatsApp</p>
            <img src={qrCode.startsWith('data:') ? qrCode : `data:image/png;base64,${qrCode}`} alt="QR Code" className="w-64 h-64" />
            <Button variant="outline" onClick={() => setQrCode(null)}>Fechar</Button>
          </CardContent>
        </Card>
      )}

      {instances && instances.length > 0 && (
        <div className="flex gap-3 overflow-x-auto pb-2 shrink-0">
          {instances.map((inst) => (
            <Card key={inst.id} className="min-w-[200px] shrink-0 cursor-pointer" onClick={() => inst.status === 'qr_code' && refreshQrMutation.mutate(inst.id)}>
              <CardContent className="p-4 flex items-center gap-3">
                <div className={cn(
                  'rounded-full p-2',
                  inst.status === 'connected' ? 'bg-green-500/10 text-green-500' : 'bg-red-500/10 text-red-500'
                )}>
                  {inst.status === 'connected' ? <Wifi className="h-4 w-4" /> : <WifiOff className="h-4 w-4" />}
                </div>
                <div>
                  <p className="font-medium text-sm">{inst.name}</p>
                  <p className="text-xs text-muted-foreground capitalize">{inst.status}</p>
                </div>
                {inst.status === 'qr_code' && <QrCode className="h-4 w-4 text-muted-foreground ml-auto" />}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-[360px_1fr] gap-0 border rounded-xl overflow-hidden flex-1 min-h-0">
        <div
          className={cn(
            'border-r flex flex-col bg-card min-h-0 h-full overflow-hidden',
            selectedConversation && 'hidden lg:flex'
          )}
        >
          <div className="p-3 border-b flex gap-2">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                placeholder="Buscar conversas..."
                className="pl-10"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <Button
              type="button"
              variant="outline"
              size="icon"
              title="Atualizar conversas"
              disabled={refreshConversationsMutation.isPending}
              onClick={() => refreshConversationsMutation.mutate()}
            >
              <RefreshCw className={cn(
                'h-4 w-4',
                (refreshConversationsMutation.isPending || isFetchingConversations) && 'animate-spin'
              )} />
            </Button>
          </div>
          <div className="flex-1 overflow-y-auto min-h-0">
            {filteredConversations?.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-full text-center p-6">
                <Phone className="h-10 w-10 text-muted-foreground mb-3" />
                <p className="text-sm text-muted-foreground">Nenhuma conversa</p>
              </div>
            ) : (
              filteredConversations?.map((conv) => (
                <ConversationListItem
                  key={conv.id}
                  conversation={conv}
                  isSelected={selectedConversation === conv.id}
                  onSelect={() => setSelectedConversation(conv.id)}
                  onCrmOpen={() => setCrmDialogConv(conv)}
                  onRibbonDrop={setRibbonDrop}
                />
              ))
            )}
          </div>
        </div>

        <div
          className={cn(
            'flex flex-col bg-background min-h-0 h-full overflow-hidden',
            !selectedConversation && 'hidden lg:flex'
          )}
        >
          {selectedConversation && selectedConv ? (
            <>
              <ChatHeaderDropZone
                conversation={selectedConv}
                onCrmOpen={() => setCrmDialogConv(selectedConv)}
                onRibbonDrop={setRibbonDrop}
              >
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="lg:hidden shrink-0"
                  onClick={() => setSelectedConversation(null)}
                >
                  <ArrowLeft className="h-4 w-4" />
                </Button>
              </ChatHeaderDropZone>

              <div className="flex-1 overflow-y-auto min-h-0 p-4 space-y-3 bg-[url('data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iNDAiIGhlaWdodD0iNDAiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+PGcgZmlsbD0ibm9uZSIgZmlsbC1ydWxlPSJldmVub2RkIj48ZyBmaWxsPSIjMDAwIiBmaWxsLW9wYWNpdHk9IjAuMDIiPjxwYXRoIGQ9Ik0wIDQwaDQwVjBIMHoiLz48L2c+PC9nPjwvc3ZnPg==')]">
                {messages?.map((msg) => (
                  <div
                    key={msg.id}
                    className={cn(
                      'flex',
                      msg.direction === 'outbound' ? 'justify-end' : 'justify-start'
                    )}
                  >
                    <div
                      className={cn(
                        'max-w-[70%] rounded-2xl px-4 py-2 text-sm shadow-sm',
                        msg.direction === 'outbound'
                          ? 'bg-primary text-primary-foreground rounded-br-md'
                          : 'bg-card border rounded-bl-md'
                      )}
                    >
                      <p>{msg.content}</p>
                      <p className={cn(
                        'text-[10px] mt-1',
                        msg.direction === 'outbound' ? 'text-primary-foreground/70' : 'text-muted-foreground'
                      )}>
                        {formatDate(msg.created_at).split(' ')[1]}
                      </p>
                    </div>
                  </div>
                ))}
              </div>

              <div className="p-4 border-t bg-card shrink-0">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!messageText.trim()) return;
                    sendMutation.mutate({ conversation_id: selectedConversation, content: messageText });
                  }}
                  className="flex gap-2"
                >
                  <Input
                    placeholder="Digite uma mensagem..."
                    value={messageText}
                    onChange={(e) => setMessageText(e.target.value)}
                    className="flex-1"
                  />
                  <Button type="submit" disabled={sendMutation.isPending || !messageText.trim()}>
                    <Send className="h-4 w-4" />
                  </Button>
                </form>
              </div>
            </>
          ) : (
            <div className="flex flex-col items-center justify-center h-full text-center">
              <MessageCircle className="h-16 w-16 text-muted-foreground/30 mb-4" />
              <h3 className="text-lg font-semibold text-muted-foreground">Selecione uma conversa</h3>
              <p className="text-sm text-muted-foreground mt-1">Escolha uma conversa para começar o atendimento</p>
            </div>
          )}
        </div>
      </div>

      <ConvertCrmDialog conversation={crmDialogConv} onClose={() => setCrmDialogConv(null)} />
      <RibbonDropConfirmDialog pending={ribbonDrop} onClose={() => setRibbonDrop(null)} />
      <LeadRibbonDock />
    </div>
  );
}

function MessageCircle(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />
    </svg>
  );
}
