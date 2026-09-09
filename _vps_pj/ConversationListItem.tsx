import { formatTime, cn, getConversationDisplayName } from '@/lib/utils';
import { isAwaitingAttendant } from '@/lib/conversation-status';
import { CrmActionButton } from './ConvertCrmDialog';
import { ConversationDropRow, useConversationRowDrop } from './ConversationDropRow';
import { WhatsAppAvatar } from './WhatsAppAvatar';
import { ContactNameBadge } from './ContactNameBadge';
import { ConversationTagsDisplay, type CrmTag } from './ConversationTags';
import { ResponseWindowTimer } from './ResponseWindowTimer';
import { ClientCompanyIcon } from '@/components/branding/ClientCompanyIcon';
import type { ConversationDropTarget, PendingRibbonDrop } from './LeadRibbonDock';

interface ConversationListItemProps {
  conversation: ConversationDropTarget & {
    client_name?: string;
    contact_name?: string;
    contact_phone?: string;
    client_cnpj?: string | null;
    last_message_preview?: string;
    last_message_at?: string;
    last_inbound_at?: string | null;
    unread_count: number;
    status?: string;
    stage_color?: string;
    stage_name?: string;
    tags?: CrmTag[];
  };
  isSelected: boolean;
  onSelect: () => void;
  onCrmOpen: () => void;
  onRibbonDrop: (data: PendingRibbonDrop) => void;
  onTagsOpen?: () => void;
}

export function ConversationListItem({
  conversation,
  isSelected,
  onSelect,
  onCrmOpen,
  onRibbonDrop,
  onTagsOpen,
}: ConversationListItemProps) {
  const { dragOver, dropProps } = useConversationRowDrop(conversation, onRibbonDrop);
  const displayName = getConversationDisplayName(conversation);
  const hasUnread = conversation.unread_count > 0;
  const awaitingAttendant = isAwaitingAttendant(conversation.status);

  return (
    <ConversationDropRow
      conversation={conversation}
      isSelected={isSelected}
      dragOver={dragOver}
      dropProps={dropProps}
      onSelect={onSelect}
      awaitingAttendant={awaitingAttendant}
    >
      <WhatsAppAvatar name={displayName} />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-1">
            <ClientCompanyIcon hasCnpj={conversation.client_cnpj} />
            <ContactNameBadge
              name={displayName}
              stageColor={conversation.stage_color}
              stageName={conversation.stage_name}
              bold={hasUnread}
              className="text-[17px] leading-[21px] text-[#111b21] dark:text-[#e9edef]"
            />
            {awaitingAttendant && (
              <span className="shrink-0 rounded-full bg-orange-500 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white">
                Atendente
              </span>
            )}
            <CrmActionButton conversation={conversation} onOpen={onCrmOpen} />
            <ResponseWindowTimer lastInboundAt={conversation.last_inbound_at} />
          </div>
          {conversation.last_message_at && (
            <span
              className={cn(
                'shrink-0 text-xs leading-none',
                hasUnread ? 'text-[#25d366] font-medium' : 'text-[#667781] dark:text-[#8696a0]'
              )}
            >
              {formatTime(conversation.last_message_at)}
            </span>
          )}
        </div>
        <div className="mt-0.5 flex items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            <p
              className={cn(
                'truncate text-sm leading-[20px] text-[#667781] dark:text-[#8696a0]',
                hasUnread && 'font-medium text-[#111b21] dark:text-[#d1d7db]'
              )}
            >
              {conversation.last_message_preview || 'Sem mensagens'}
            </p>
            <ConversationTagsDisplay tags={conversation.tags} onManage={onTagsOpen} compact />
          </div>
          {hasUnread && (
            <span className="flex h-[19px] min-w-[19px] shrink-0 items-center justify-center rounded-full bg-[#25d366] px-1.5 text-[11px] font-medium text-white">
              {conversation.unread_count > 99 ? '99+' : conversation.unread_count}
            </span>
          )}
        </div>
      </div>
    </ConversationDropRow>
  );
}
