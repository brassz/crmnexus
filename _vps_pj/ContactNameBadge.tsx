import { cn, hexToRgba } from '@/lib/utils';

interface ContactNameBadgeProps {
  name: string;
  stageColor?: string;
  stageName?: string;
  bold?: boolean;
  className?: string;
}

export function ContactNameBadge({
  name,
  stageColor,
  stageName,
  bold,
  className,
}: ContactNameBadgeProps) {
  return (
    <span
      className={cn(
        'inline-block max-w-full truncate rounded px-1.5 py-0.5',
        bold && 'font-semibold',
        className
      )}
      style={stageColor ? { backgroundColor: hexToRgba(stageColor, 0.22) } : undefined}
      title={stageName ? `${name} · ${stageName}` : name}
    >
      {name}
    </span>
  );
}
