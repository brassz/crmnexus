import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, Tag } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { cn, hexToRgba } from '@/lib/utils';

export interface CrmTag {
  id: string;
  name: string;
  color: string;
}

const TAG_COLORS = ['#6366f1', '#22c55e', '#f59e0b', '#ef4444', '#06b6d4', '#8b5cf6', '#ec4899'];

interface TagPickerProps {
  selectedIds: string[];
  onChange: (ids: string[]) => void;
  compact?: boolean;
}

export function TagPicker({ selectedIds, onChange, compact }: TagPickerProps) {
  const [newTagName, setNewTagName] = useState('');
  const [newTagColor, setNewTagColor] = useState(TAG_COLORS[0]);
  const queryClient = useQueryClient();

  const { data: tags = [] } = useQuery({
    queryKey: ['whatsapp-tags'],
    queryFn: () => api.get('/whatsapp/tags').then((r) => r.data.data as CrmTag[]),
  });

  const createTagMutation = useMutation({
    mutationFn: (data: { name: string; color: string }) => api.post('/whatsapp/tags', data),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['whatsapp-tags'] });
      const created = res.data.data as CrmTag;
      onChange([...selectedIds, created.id]);
      setNewTagName('');
      toast.success('Etiqueta criada!');
    },
    onError: (err: { response?: { data?: { error?: string } } }) =>
      toast.error(err.response?.data?.error || 'Erro ao criar etiqueta'),
  });

  const toggleTag = (tagId: string) => {
    if (selectedIds.includes(tagId)) {
      onChange(selectedIds.filter((id) => id !== tagId));
    } else {
      onChange([...selectedIds, tagId]);
    }
  };

  return (
    <div className={cn('space-y-3', compact && 'space-y-2')}>
      <div className="flex flex-wrap gap-2">
        {tags.map((tag) => {
          const selected = selectedIds.includes(tag.id);
          return (
            <button
              key={tag.id}
              type="button"
              onClick={() => toggleTag(tag.id)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium transition-all',
                selected ? 'ring-2 ring-offset-1' : 'opacity-70 hover:opacity-100'
              )}
              style={{
                backgroundColor: hexToRgba(tag.color, selected ? 0.35 : 0.18),
                color: tag.color,
                ...(selected ? { ringColor: tag.color } : {}),
              }}
            >
              <Tag className="h-3 w-3" />
              {tag.name}
            </button>
          );
        })}
        {tags.length === 0 && (
          <p className="text-xs text-muted-foreground">Nenhuma etiqueta ainda — crie abaixo.</p>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t pt-3">
        <input
          type="text"
          value={newTagName}
          onChange={(e) => setNewTagName(e.target.value)}
          placeholder="Nova etiqueta"
          className="h-8 flex-1 min-w-[120px] rounded-md border border-input bg-background px-2 text-sm"
        />
        <div className="flex gap-1">
          {TAG_COLORS.map((color) => (
            <button
              key={color}
              type="button"
              onClick={() => setNewTagColor(color)}
              className={cn(
                'h-6 w-6 rounded-full border-2',
                newTagColor === color ? 'border-foreground scale-110' : 'border-transparent'
              )}
              style={{ backgroundColor: color }}
            />
          ))}
        </div>
        <button
          type="button"
          disabled={!newTagName.trim() || createTagMutation.isPending}
          onClick={() => createTagMutation.mutate({ name: newTagName.trim(), color: newTagColor })}
          className="inline-flex h-8 items-center gap-1 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground disabled:opacity-50"
        >
          <Plus className="h-3.5 w-3.5" />
          Criar
        </button>
      </div>
    </div>
  );
}

interface ConversationTagsDisplayProps {
  tags?: CrmTag[];
  onManage?: () => void;
  compact?: boolean;
}

export function ConversationTagsDisplay({ tags = [], onManage, compact }: ConversationTagsDisplayProps) {
  if (!tags.length && !onManage) return null;

  return (
    <div className={cn('flex flex-wrap items-center gap-1', compact ? 'mt-0.5' : 'mt-1')}>
      {tags.map((tag) => (
        <span
          key={tag.id}
          className="inline-flex max-w-[120px] truncate rounded-full px-2 py-0.5 text-[10px] font-medium"
          style={{
            backgroundColor: hexToRgba(tag.color, 0.2),
            color: tag.color,
          }}
          title={tag.name}
        >
          {tag.name}
        </span>
      ))}
      {onManage && (
        <button
          type="button"
          onClick={onManage}
          className="inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] text-[#667781] hover:bg-[#f0f2f5] dark:text-[#8696a0] dark:hover:bg-[#2a3942]"
        >
          <Tag className="h-3 w-3" />
          {tags.length ? 'Editar' : 'Etiquetas'}
        </button>
      )}
    </div>
  );
}
