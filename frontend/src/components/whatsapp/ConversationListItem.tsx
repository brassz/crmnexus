import { formatDate } from '@/lib/utils';
import { CrmActionButton } from './ConvertCrmDialog';
import { ConversationDropRow, useConversationRowDrop } from './ConversationDropRow';
import type { ConversationDropTarget, PendingRibbonDrop } from './LeadRibbonDock';

interface ConversationListItemProps {
  conversation: ConversationDropTarget & {
    last_message_preview?: string;
    last_message_at?: string;
    unread_count: number;
  };
  isSelected: boolean;
  onSelect: () => void;
  onCrmOpen: () => void;
  onRibbonDrop: (data: PendingRibbonDrop) => void;
}

export function ConversationListItem({
  conversation,
  isSelected,
  onSelect,
  onCrmOpen,
  onRibbonDrop,
}: ConversationListItemProps) {
  const { dragOver, dropProps } = useConversationRowDrop(conversation, onRibbonDrop);

  return (
    <ConversationDropRow
      conversation={conversation}
      isSelected={isSelected}
      dragOver={dragOver}
      dropProps={dropProps}
      onSelect={onSelect}
    >
      <div className="flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary font-semibold shrink-0">
        {(conversation.contact_name || conversation.contact_phone || '?').charAt(0).toUpperCase()}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1">
          <p className="font-medium truncate">{conversation.contact_name || conversation.contact_phone}</p>
          <CrmActionButton conversation={conversation} onOpen={onCrmOpen} />
          {conversation.last_message_at && (
            <span className="text-xs text-muted-foreground shrink-0 ml-auto">
              {formatDate(conversation.last_message_at).split(' ')[1]}
            </span>
          )}
        </div>
        <p className="text-sm text-muted-foreground truncate">
          {conversation.last_message_preview || 'Sem mensagens'}
        </p>
      </div>
      {conversation.unread_count > 0 && (
        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary text-primary-foreground text-xs font-bold shrink-0">
          {conversation.unread_count}
        </span>
      )}
    </ConversationDropRow>
  );
}
