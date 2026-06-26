import { cn } from '@/lib/utils';
import {
  useConversationDropZone,
  type ConversationDropTarget,
  type PendingRibbonDrop,
} from './LeadRibbonDock';

interface ConversationDropRowProps {
  conversation: ConversationDropTarget;
  isSelected: boolean;
  dragOver: boolean;
  dropProps: React.HTMLAttributes<HTMLDivElement>;
  onSelect: () => void;
  children: React.ReactNode;
}

export function ConversationDropRow({
  conversation,
  isSelected,
  dragOver,
  dropProps,
  onSelect,
  children,
}: ConversationDropRowProps) {
  return (
    <div
      {...dropProps}
      onClick={onSelect}
      className={cn(
        'w-full flex items-center gap-2 p-4 hover:bg-accent transition-colors border-b cursor-pointer',
        isSelected && 'bg-accent',
        dragOver && 'ring-2 ring-inset ring-primary bg-primary/10 scale-[1.01]',
        !conversation.is_group && dragOver && 'shadow-md'
      )}
    >
      {children}
    </div>
  );
}

export function useConversationRowDrop(
  conversation: ConversationDropTarget,
  onRibbonDrop: (data: PendingRibbonDrop) => void
) {
  return useConversationDropZone(conversation, onRibbonDrop);
}
