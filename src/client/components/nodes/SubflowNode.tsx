import {
  Handle,
  NodeResizer,
  Position,
  type NodeProps,
} from '@xyflow/react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { FlowNode } from '@/common/model';
import { useEditorActorRef, useEditorSelector } from '@/client/stores';
import { useRunNodeVisual, useEditorLocked } from '@/client/components/canvas/RunHighlight';
import { cn } from '@/client/lib/utils';
import { NodeAddButton, NodeDeleteButton } from './NodeShell';

export function SubflowNode({ id, data, selected }: NodeProps<FlowNode>) {
  const actorRef = useEditorActorRef();
  const locked = useEditorLocked();
  const childCount = useEditorSelector(
    (snapshot) =>
      snapshot.context.doc.nodes.filter((node) => node.parentId === id)
        .length,
  );
  const collapsed = Boolean(data.ui?.collapsed);
  const visual = useRunNodeVisual(id);
  const active = visual === 'active';
  const visited = visual === 'visited';
  const failed = visual === 'error';

  return (
    <div
      className={cn(
        'group pointer-events-none relative h-full w-full rounded-xl border-2 border-dashed border-violet-500/40 bg-violet-500/5 text-card-foreground shadow-sm',
        selected && 'border-violet-500 ring-2 ring-primary ring-offset-2 ring-offset-background',
        visited &&
          'border-emerald-500 bg-emerald-500/5 ring-2 ring-emerald-500 ring-offset-2 ring-offset-background',
        active &&
          'border-emerald-500 bg-emerald-500/5 ring-2 ring-emerald-500 ring-offset-2 ring-offset-background shadow-[0_0_24px_rgba(16,185,129,0.25)]',
        failed &&
          'border-destructive bg-destructive/5 ring-2 ring-destructive ring-offset-2 ring-offset-background shadow-[0_0_24px_rgba(239,68,68,0.25)]',
      )}
    >
      {(active || failed) && (
        <span
          aria-label={failed ? '运行出错节点' : '当前运行节点'}
          className="pointer-events-none absolute -right-1.5 -top-1.5 z-10 flex size-3 items-center justify-center"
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
      <div className="pointer-events-auto">
        <NodeResizer
          minWidth={240}
          minHeight={160}
          isVisible={selected && !locked}
          lineClassName="border-violet-500/60"
          handleClassName="bg-violet-500"
        />
      </div>

      <Handle
        type="target"
        position={Position.Top}
        id="in"
        className="pointer-events-auto size-2.5 border-2 border-background bg-primary"
      />

      <div className="pointer-events-auto flex h-14 items-center justify-between gap-2 rounded-t-xl border-b border-violet-500/30 bg-violet-500/10 px-3">
        <div className="min-w-0">
          <span className="inline-flex rounded bg-violet-500/20 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-violet-700 dark:text-violet-300">
            Subflow
          </span>
          <div className="truncate text-sm font-medium">{data.label}</div>
        </div>
        <div className="flex items-center gap-0.5">
          {!locked && (
            <button
              type="button"
              aria-label={collapsed ? '展开子流程' : '折叠子流程'}
              title={collapsed ? '展开子流程' : '折叠子流程'}
              className="nodrag nopan rounded p-1 text-muted-foreground hover:bg-violet-500/15 hover:text-violet-700 dark:hover:text-violet-300"
              onClick={(event) => {
                event.stopPropagation();
                actorRef.send({
                  type: 'NODE_UPDATE',
                  id,
                  data: {
                    ui: {
                      ...data.ui,
                      collapsed: !collapsed,
                    },
                  },
                });
              }}
            >
              {collapsed ? (
                <ChevronRight className="size-3.5" />
              ) : (
                <ChevronDown className="size-3.5" />
              )}
            </button>
          )}
          <NodeAddButton id={id} sourceHandle="out" />
          <NodeDeleteButton id={id} />
        </div>
      </div>

      <div className="pointer-events-none px-3 py-2 text-[11px] text-muted-foreground">
        {data.ui?.skip
          ? `已跳过 · ${childCount} 个直接子节点`
          : collapsed
            ? `已折叠 · ${childCount} 个直接子节点`
            : childCount === 0
              ? '把节点拖进来，或使用起始/结束节点搭建子流程'
              : `${childCount} 个直接子节点`}
      </div>

      <Handle
        type="source"
        position={Position.Bottom}
        id="out"
        className="pointer-events-auto size-2.5 border-2 border-background bg-primary"
      />
      <Handle
        type="source"
        position={Position.Right}
        id="out:error"
        title="错误出口"
        className="pointer-events-auto size-2.5 border-2 border-background bg-destructive"
      />
    </div>
  );
}
