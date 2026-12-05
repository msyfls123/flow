import type { ReactNode } from 'react';
import { Handle, Position } from '@xyflow/react';
import { Plus, Trash2 } from 'lucide-react';
import { getHandles } from '@/common/model';
import { useEditorActorRef, useEditorSelector } from '@/client/stores';
import { useRunNodeVisual, useEditorLocked } from '@/client/components/canvas/RunHighlight';
import { cn } from '@/client/lib/utils';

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
  const locked = useEditorLocked();
  if (locked) return null;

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

export function NodeAddButton({
  id,
  sourceHandle,
}: {
  id: string;
  sourceHandle: string;
}) {
  const actorRef = useEditorActorRef();
  const locked = useEditorLocked();
  const canAdd = useEditorSelector((snapshot) => {
    const node = snapshot.context.doc.nodes.find((item) => item.id === id);
    if (!node) return false;
    const handle = getHandles(node).find((item) => item.id === sourceHandle);
    if (!handle) return false;
    if (handle.maxEdges == null) return true;
    const count = snapshot.context.doc.edges.filter(
      (edge) => edge.source === id && edge.sourceHandle === sourceHandle,
    ).length;
    return count < handle.maxEdges;
  });

  if (locked) return null;

  return (
    <button
      type="button"
      aria-label="添加下游节点"
      title={canAdd ? '添加下游任务节点' : '该输出端口已达到最大连接数'}
      disabled={!canAdd}
      className="nodrag nopan rounded p-1 text-muted-foreground opacity-0 transition hover:bg-primary/10 hover:text-primary group-hover:opacity-100 disabled:cursor-not-allowed disabled:opacity-30"
      onClick={(event) => {
        event.stopPropagation();
        actorRef.send({
          type: 'NODE_ADD_AFTER',
          sourceId: id,
          sourceHandle,
          nodeType: 'task',
        });
      }}
    >
      <Plus className="size-3.5" />
    </button>
  );
}

interface ExtraSourceHandle {
  id: string;
  label?: string;
  tone?: 'sky' | 'amber';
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
  addHandle?: string;
  sourceHandles?: ExtraSourceHandle[];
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
  addHandle,
  sourceHandles,
  children,
}: NodeShellProps) {
  const visual = useRunNodeVisual(id);
  const active = visual === 'active';
  const visited = visual === 'visited';
  const failed = visual === 'error';

  return (
    <div
      className={cn(
        'group relative rounded-lg border bg-card text-card-foreground shadow-sm transition',
        compact ? 'w-[140px]' : 'w-[190px]',
        dashed && 'border-dashed',
        selected && 'ring-2 ring-primary ring-offset-2 ring-offset-background',
        visited &&
          'border-emerald-500 ring-2 ring-emerald-500 ring-offset-2 ring-offset-background',
        active &&
          'border-emerald-500 ring-2 ring-emerald-500 ring-offset-2 ring-offset-background shadow-[0_0_24px_rgba(16,185,129,0.25)]',
        failed &&
          'border-destructive ring-2 ring-destructive ring-offset-2 ring-offset-background shadow-[0_0_24px_rgba(239,68,68,0.25)]',
      )}
    >
      {(active || failed) && (
        <span
          aria-label={failed ? '运行出错节点' : '当前运行节点'}
          className="pointer-events-none absolute -right-1.5 -top-1.5 flex size-3 items-center justify-center"
        >
          <span
            className={cn(
              'absolute inline-flex size-3 animate-ping rounded-full opacity-60',
              failed ? 'bg-red-400' : 'bg-emerald-400',
            )}
          />
          <span
            className={cn(
              'relative inline-flex size-2 rounded-full',
              failed ? 'bg-destructive' : 'bg-emerald-500',
            )}
          />
        </span>
      )}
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
        <div className="flex items-center gap-0.5">
          {addHandle && <NodeAddButton id={id} sourceHandle={addHandle} />}
          <NodeDeleteButton id={id} />
        </div>
      </div>

      {children && (
        <div className="border-t px-3 py-1.5 text-[11px] text-muted-foreground">
          {children}
        </div>
      )}

      {sourceHandles && sourceHandles.length > 0 ? (
        <>
          <div className="relative h-4 border-t px-2 pt-0.5 text-[10px] text-muted-foreground">
            {sourceHandles.map((handle, index) => (
              <span
                key={handle.id}
                className="absolute max-w-16 -translate-x-1/2 truncate"
                style={{
                  left: `${((index + 1) / (sourceHandles.length + 1)) * 100}%`,
                }}
                title={handle.label ?? handle.id}
              >
                {handle.label ?? handle.id}
              </span>
            ))}
          </div>
          {sourceHandles.map((handle, index) => (
            <Handle
              key={handle.id}
              type="source"
              position={Position.Bottom}
              id={handle.id}
              style={{
                left: `${((index + 1) / (sourceHandles.length + 1)) * 100}%`,
              }}
              className={cn(
                'size-2.5 border-2 border-background',
                handle.tone === 'amber' ? 'bg-amber-500' : 'bg-sky-500',
              )}
            />
          ))}
        </>
      ) : (
        showSource && (
          <Handle
            type="source"
            position={Position.Bottom}
            id="out"
            className="size-2.5 border-2 border-background bg-primary"
          />
        )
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
