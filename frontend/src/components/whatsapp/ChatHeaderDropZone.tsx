import { cn } from '@/lib/utils';
import { CrmActionButton } from './ConvertCrmDialog';
import { useConversationRowDrop } from './ConversationDropRow';
import type { ConversationDropTarget, PendingRibbonDrop } from './LeadRibbonDock';

interface ChatHeaderDropZoneProps {
  conversation: ConversationDropTarget;
  onCrmOpen: () => void;
  onRibbonDrop: (data: PendingRibbonDrop) => void;
  children?: React.ReactNode;
}

export function ChatHeaderDropZone({
  conversation,
  onCrmOpen,
  onRibbonDrop,
  children,
}: ChatHeaderDropZoneProps) {
  const { dragOver, dropProps } = useConversationRowDrop(conversation, onRibbonDrop);

  return (
    <div
      {...dropProps}
      className={cn(
        'flex items-center gap-3 p-4 border-b bg-card shrink-0 transition-all',
        dragOver && 'ring-2 ring-inset ring-primary bg-primary/10'
      )}
    >
      {children}
      <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/10 text-primary font-semibold shrink-0">
        {(conversation.contact_name || '?').charAt(0).toUpperCase()}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1">
          <p className="font-medium truncate">{conversation.contact_name || conversation.contact_phone}</p>
          <CrmActionButton conversation={conversation} onOpen={onCrmOpen} />
        </div>
        <p className="text-xs text-muted-foreground">{conversation.contact_phone}</p>
      </div>
    </div>
  );
}
