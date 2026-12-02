import type { ReactNode } from 'react';
import { Handle, Position } from '@xyflow/react';
import { Trash2 } from 'lucide-react';
import { useEditorActorRef } from '@/stores';
import { cn } from '@/lib/utils';

type NodeTone = 'emerald' | 'rose' | 'blue' | 'violet' | 'amber' | 'slate';

const toneClasses: Record<NodeTone, string> = {
  emerald: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  rose: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
  blue: 'bg-blue-500/15 text-blue-700 dark:text-blue-300',
  violet: 'bg-violet-500/15 text-violet-700 dark:text-violet-300',
  amber: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  slate: 'bg-muted text-muted-foreground',
};

export function NodeDeleteButton({ id }: { id: string }) {
  const actorRef = useEditorActorRef();

  return (
    <button
      type="button"
      aria-label="删除节点"
      title="删除节点"
      className="nodrag nopan rounded p-1 text-muted-foreground opacity-0 transition hover:bg-destructive/10 hover:text-destructive group-hover:opacity-100"
      onClick={(event) => {
        event.stopPropagation();
        actorRef.send({ type: 'NODES_REMOVE', ids: [id] });
      }}
    >
      <Trash2 className="size-3.5" />
    </button>
  );
}

interface NodeShellProps {
  id: string;
  label: string;
  badge: string;
  tone?: NodeTone;
  subtitle?: string;
  selected?: boolean;
  compact?: boolean;
  dashed?: boolean;
  showTarget?: boolean;
  showSource?: boolean;
  showError?: boolean;
  children?: ReactNode;
}

export function NodeShell({
  id,
  label,
  badge,
  tone = 'slate',
  subtitle,
  selected,
  compact,
  dashed,
  showTarget = true,
  showSource = true,
  showError = false,
  children,
}: NodeShellProps) {
  return (
    <div
      className={cn(
        'group relative rounded-lg border bg-card text-card-foreground shadow-sm transition',
        compact ? 'w-[140px]' : 'w-[190px]',
        dashed && 'border-dashed',
        selected && 'ring-2 ring-primary ring-offset-2 ring-offset-background',
      )}
    >
      {showTarget && (
        <Handle
          type="target"
          position={Position.Top}
          id="in"
          className="size-2.5 border-2 border-background bg-primary"
        />
      )}

      <div className="flex items-start justify-between gap-2 px-3 py-2">
        <div className="min-w-0">
          <span
            className={cn(
              'inline-flex rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide',
              toneClasses[tone],
            )}
          >
            {badge}
          </span>
          <div className="mt-1 truncate text-sm font-medium">{label}</div>
          {subtitle && (
            <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
              {subtitle}
            </div>
          )}
        </div>
        <NodeDeleteButton id={id} />
      </div>

      {children && (
        <div className="border-t px-3 py-1.5 text-[11px] text-muted-foreground">
          {children}
        </div>
      )}

      {showSource && (
        <Handle
          type="source"
          position={Position.Bottom}
          id="out"
          className="size-2.5 border-2 border-background bg-primary"
        />
      )}
      {showError && (
        <Handle
          type="source"
          position={Position.Right}
          id="out:error"
          title="错误出口"
          className="size-2.5 border-2 border-background bg-destructive"
        />
      )}
    </div>
  );
}
