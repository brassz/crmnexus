import { useEffect, useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { GripVertical, Tag, X } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { TagPicker } from './ConversationTags';
import { cn, getConversationDisplayName } from '@/lib/utils';

export interface PipelineStage {
  id: string;
  name: string;
  color: string;
  sort_order: number;
}

export interface ConversationDropTarget {
  id: string;
  contact_name?: string;
  contact_phone?: string;
  client_id?: string;
  client_name?: string;
  is_group?: boolean;
}

export const RIBBON_DRAG_TYPE = 'application/crmnexus-stage';

export interface PendingRibbonDrop {
  conversation: ConversationDropTarget;
  stage: PipelineStage;
}

interface DropConfirmDialogProps {
  pending: PendingRibbonDrop | null;
  instanceId?: string | null;
  onClose: () => void;
}

export function RibbonDropConfirmDialog({ pending, instanceId, onClose }: DropConfirmDialogProps) {
  const queryClient = useQueryClient();
  const [tagIds, setTagIds] = useState<string[]>([]);

  useEffect(() => {
    setTagIds([]);
  }, [pending?.conversation.id]);

  const convertMutation = useMutation({
    mutationFn: () =>
      api.post(`/whatsapp/conversations/${pending!.conversation.id}/convert-crm`, {
        stage_id: pending!.stage.id,
        title: getConversationDisplayName(pending!.conversation).trim(),
        value: 0,
        tag_ids: tagIds.length ? tagIds : undefined,
        instance_id: instanceId || undefined,
      }),
    onSuccess: () => {
      toast.success(`Lead criado em "${pending!.stage.name}"!`);
      if (instanceId) {
        queryClient.invalidateQueries({ queryKey: ['whatsapp-conversations', instanceId] });
      } else {
        queryClient.invalidateQueries({ queryKey: ['whatsapp-conversations'] });
      }
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      queryClient.invalidateQueries({ queryKey: ['clients'] });
      onClose();
    },
    onError: (err: { response?: { data?: { error?: string } } }) =>
      toast.error(err.response?.data?.error || 'Erro ao classificar lead'),
  });

  if (!pending) return null;

  const name = getConversationDisplayName(pending.conversation);

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4">
      <Card className="w-full max-w-sm shadow-xl">
        <CardContent className="p-6 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-lg font-semibold">Confirmar classificação</h3>
              <p className="text-sm text-muted-foreground mt-1">Criar lead para este contato?</p>
            </div>
            <Button variant="ghost" size="icon" onClick={onClose}>
              <X className="h-4 w-4" />
            </Button>
          </div>

          <div className="rounded-lg border bg-muted/40 p-4 space-y-3">
            <div>
              <p className="text-xs text-muted-foreground">Contato</p>
              <p className="font-medium">{name}</p>
              {pending.conversation.contact_phone && (
                <p className="text-sm text-muted-foreground">{pending.conversation.contact_phone}</p>
              )}
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Estágio</p>
              <div className="flex items-center gap-2 mt-1">
                <span
                  className="h-3 w-10 rounded-sm shrink-0"
                  style={{ backgroundColor: pending.stage.color }}
                />
                <span className="font-medium">{pending.stage.name}</span>
              </div>
            </div>
          </div>

          <p className="text-xs text-muted-foreground">
            {pending.conversation.client_id
              ? 'Um novo lead será criado para o cliente já cadastrado.'
              : 'O cliente será criado automaticamente e vinculado a esta conversa.'}
          </p>

          <div className="space-y-2">
            <p className="text-xs font-medium text-muted-foreground">Etiquetas (opcional)</p>
            <TagPicker selectedIds={tagIds} onChange={setTagIds} compact />
          </div>

          <div className="flex gap-2">
            <Button variant="outline" className="flex-1" onClick={onClose}>
              Cancelar
            </Button>
            <Button
              className="flex-1"
              disabled={convertMutation.isPending}
              onClick={() => convertMutation.mutate()}
            >
              Confirmar
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

interface LeadRibbonDockProps {
  hint?: string;
}

export function LeadRibbonDock({
  hint = 'Arraste a fita colorida e solte sobre o contato na lista.',
}: LeadRibbonDockProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const [isDraggingPanel, setIsDraggingPanel] = useState(false);
  const [draggingStage, setDraggingStage] = useState<PipelineStage | null>(null);
  const dragOffset = useRef({ x: 0, y: 0 });
  const panelRef = useRef<HTMLDivElement>(null);

  const { data: pipelines } = useQuery({
    queryKey: ['pipelines'],
    queryFn: () => api.get('/leads/pipelines').then((r) => r.data.data),
  });

  const stages: PipelineStage[] = (pipelines?.[0]?.pipeline_stages || []).sort(
    (a: PipelineStage, b: PipelineStage) => a.sort_order - b.sort_order
  );

  useEffect(() => {
    const handleMove = (e: MouseEvent) => {
      if (!isDraggingPanel) return;
      setPosition({
        x: e.clientX - dragOffset.current.x,
        y: e.clientY - dragOffset.current.y,
      });
    };
    const handleUp = () => setIsDraggingPanel(false);

    if (isDraggingPanel) {
      window.addEventListener('mousemove', handleMove);
      window.addEventListener('mouseup', handleUp);
    }
    return () => {
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleUp);
    };
  }, [isDraggingPanel]);

  const startPanelDrag = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('button')) return;
    if (!panelRef.current) return;
    const rect = panelRef.current.getBoundingClientRect();
    dragOffset.current = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    if (position.x === 0 && position.y === 0) {
      setPosition({ x: rect.left, y: rect.top });
    }
    setIsDraggingPanel(true);
  };

  const panelStyle: React.CSSProperties =
    position.x || position.y
      ? { left: position.x, top: position.y }
      : { right: 16, bottom: 16 };

  return (
    <div
      ref={panelRef}
      className={cn(
        'fixed z-40 w-72 shadow-2xl rounded-xl border bg-card/95 backdrop-blur-sm',
        isDraggingPanel && 'cursor-grabbing select-none'
      )}
      style={panelStyle}
    >
      <div
        className="flex items-center gap-2 px-3 py-2 border-b cursor-grab active:cursor-grabbing"
        onMouseDown={startPanelDrag}
      >
        <GripVertical className="h-4 w-4 text-muted-foreground shrink-0" />
        <Tag className="h-4 w-4 text-primary shrink-0" />
        <span className="text-sm font-semibold flex-1">Classificar leads</span>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-7 w-7 shrink-0"
          onClick={() => setCollapsed((v) => !v)}
        >
          {collapsed ? '+' : '−'}
        </Button>
      </div>

      {!collapsed && (
        <div className="p-3 space-y-2 max-h-[50vh] overflow-y-auto">
          <p className="text-[11px] text-muted-foreground leading-snug">{hint}</p>
          {stages.map((stage) => (
            <div
              key={stage.id}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData(RIBBON_DRAG_TYPE, JSON.stringify(stage));
                e.dataTransfer.effectAllowed = 'copy';
                setDraggingStage(stage);
              }}
              onDragEnd={() => setDraggingStage(null)}
              className={cn(
                'flex items-center gap-2 rounded-md px-2 py-2 cursor-grab active:cursor-grabbing',
                'border border-transparent hover:border-border hover:shadow-sm transition-all',
                draggingStage?.id === stage.id && 'opacity-50 scale-95'
              )}
              title={`Arrastar para: ${stage.name}`}
            >
              <div
                className="h-7 w-10 rounded-sm shrink-0 shadow-inner"
                style={{ backgroundColor: stage.color }}
              />
              <span className="text-xs font-medium leading-snug">{stage.name}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function useConversationDropZone(
  conversation: ConversationDropTarget,
  onDrop: (data: PendingRibbonDrop) => void
) {
  const [dragOver, setDragOver] = useState(false);

  return {
    dragOver,
    dropProps: {
      onDragOver: (e: React.DragEvent) => {
        if (conversation.is_group) return;
        if (!e.dataTransfer.types.includes(RIBBON_DRAG_TYPE)) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'copy';
        setDragOver(true);
      },
      onDragLeave: (e: React.DragEvent) => {
        e.stopPropagation();
        setDragOver(false);
      },
      onDrop: (e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        setDragOver(false);
        if (conversation.is_group) {
          toast.error('Não é possível classificar grupos');
          return;
        }
        const raw = e.dataTransfer.getData(RIBBON_DRAG_TYPE);
        if (!raw) return;
        try {
          const stage = JSON.parse(raw) as PipelineStage;
          onDrop({ conversation, stage });
        } catch {
          toast.error('Erro ao ler estágio');
        }
      },
    },
  };
}
