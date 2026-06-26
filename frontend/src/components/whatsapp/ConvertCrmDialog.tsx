import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { UserPlus, X } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';

interface Stage {
  id: string;
  name: string;
  stage: string;
  color: string;
  sort_order: number;
}

interface ConversationCrmTarget {
  id: string;
  contact_name?: string;
  contact_phone?: string;
  client_id?: string;
  is_group?: boolean;
}

interface ConvertCrmDialogProps {
  conversation: ConversationCrmTarget | null;
  onClose: () => void;
}

export function ConvertCrmDialog({ conversation, onClose }: ConvertCrmDialogProps) {
  const [title, setTitle] = useState('');
  const [value, setValue] = useState('');
  const [selectedStage, setSelectedStage] = useState<string | null>(null);
  const queryClient = useQueryClient();

  const { data: pipelines } = useQuery({
    queryKey: ['pipelines'],
    queryFn: () => api.get('/leads/pipelines').then((r) => r.data.data),
    enabled: !!conversation,
  });

  const pipeline = pipelines?.[0];
  const stages: Stage[] = pipeline?.pipeline_stages?.sort(
    (a: Stage, b: Stage) => a.sort_order - b.sort_order
  ) || [];

  const convertMutation = useMutation({
    mutationFn: (data: { stage_id: string; title?: string; value: number }) =>
      api.post(`/whatsapp/conversations/${conversation!.id}/convert-crm`, data),
    onSuccess: (res) => {
      const stageName = res.data.data?.lead?.pipeline_stages?.name;
      toast.success(`Cliente e lead criados${stageName ? ` em "${stageName}"` : ''}!`);
      queryClient.invalidateQueries({ queryKey: ['whatsapp-conversations'] });
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      queryClient.invalidateQueries({ queryKey: ['clients'] });
      onClose();
    },
    onError: (err: { response?: { data?: { error?: string } } }) =>
      toast.error(err.response?.data?.error || 'Erro ao criar cliente/lead'),
  });

  if (!conversation) return null;

  const defaultTitle = conversation.contact_name || conversation.contact_phone || '';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <Card className="w-full max-w-md">
        <CardContent className="p-6 space-y-4">
          <div className="flex items-start justify-between">
            <div>
              <h3 className="text-lg font-semibold">
                {conversation.client_id ? 'Classificar lead' : 'Criar cliente e lead'}
              </h3>
              <p className="text-sm text-muted-foreground mt-1">
                {conversation.contact_name || conversation.contact_phone}
              </p>
            </div>
            <Button variant="ghost" size="icon" onClick={onClose}>
              <X className="h-4 w-4" />
            </Button>
          </div>

          <div className="space-y-2">
            <Label>Título do lead</Label>
            <Input
              value={title || defaultTitle}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Nome do lead"
            />
          </div>

          <div className="space-y-2">
            <Label>Valor estimado (R$)</Label>
            <Input
              type="number"
              min="0"
              step="0.01"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder="0,00"
            />
          </div>

          <div className="space-y-2">
            <Label>Classificar no estágio</Label>
            <div className="grid grid-cols-2 gap-2">
              {stages.map((stage) => (
                <button
                  key={stage.id}
                  type="button"
                  onClick={() => setSelectedStage(stage.id)}
                  className={cn(
                    'rounded-lg border p-3 text-left text-sm transition-colors',
                    selectedStage === stage.id
                      ? 'border-primary bg-primary/10 ring-2 ring-primary'
                      : 'hover:bg-accent'
                  )}
                >
                  <span
                    className="inline-block h-2 w-2 rounded-full mr-2"
                    style={{ backgroundColor: stage.color }}
                  />
                  {stage.name}
                </button>
              ))}
            </div>
          </div>

          <div className="flex gap-2 pt-2">
            <Button variant="outline" className="flex-1" onClick={onClose}>
              Cancelar
            </Button>
            <Button
              className="flex-1"
              disabled={!selectedStage || convertMutation.isPending}
              onClick={() =>
                convertMutation.mutate({
                  stage_id: selectedStage!,
                  title: (title || defaultTitle).trim(),
                  value: parseFloat(value) || 0,
                })
              }
            >
              {conversation.client_id ? 'Criar lead' : 'Criar cliente e lead'}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

interface CrmActionButtonProps {
  conversation: ConversationCrmTarget;
  onOpen: () => void;
  size?: 'sm' | 'icon';
}

export function CrmActionButton({ conversation, onOpen, size = 'icon' }: CrmActionButtonProps) {
  if (conversation.is_group) return null;

  return (
    <Button
      type="button"
      variant="ghost"
      size={size === 'sm' ? 'sm' : 'icon'}
      className={cn('shrink-0', size === 'sm' && 'h-7 px-2')}
      title={conversation.client_id ? 'Classificar lead' : 'Criar cliente e lead'}
      onClick={(e) => {
        e.stopPropagation();
        onOpen();
      }}
    >
      <UserPlus className={cn('h-4 w-4', conversation.client_id && 'text-green-600')} />
    </Button>
  );
}
