import {
  CircleDashed,
  CircleCheck,
  CircleStop,
  CircleX,
  Clock,
  Loader2,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/client/lib/utils';

function iconFor(status: string | undefined): LucideIcon {
  switch (status) {
    case 'active':
    case 'running':
      return Loader2;
    case 'waiting':
    case 'pending':
      return Clock;
    case 'done':
    case 'succeeded':
      return CircleCheck;
    case 'error':
    case 'failed':
    case 'timed_out':
      return CircleX;
    case 'stopped':
    case 'cancelled':
      return CircleStop;
    default:
      return CircleDashed;
  }
}

/** Colored status glyph shared by the run panel and run history. */
export function RunStatusIcon({
  status,
  className,
}: {
  status: string | undefined;
  className?: string;
}) {
  const Icon = iconFor(status);
  const spinning = status === 'active' || status === 'running';
  return (
    <Icon
      aria-hidden
      className={cn('size-3 shrink-0', spinning && 'animate-spin', className)}
    />
  );
}
