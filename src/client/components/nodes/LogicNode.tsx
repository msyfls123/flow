import { Handle, Position, type NodeProps } from '@xyflow/react';
import type { FlowNode, FlowNodeType } from '@/common/model';
import { useEditorSelector } from '@/client/stores';
import { useRunNodeVisual } from '@/client/components/canvas/RunHighlight';
import { cn } from '@/client/lib/utils';
import { NodeAddButton, NodeDeleteButton } from './NodeShell';

const LOGIC_LABELS: Record<
  Extract<FlowNodeType, `logic-${string}`>,
  { badge: string; description: string }
> = {
  'logic-and': { badge: 'AND', description: '所有条件为真' },
  'logic-or': { badge: 'OR', description: '任一条件为真' },
  'logic-xor': { badge: 'XOR', description: '互斥选择' },
  'logic-not': { badge: 'NOT', description: '条件取反' },
};

// React Flow scales handles with the canvas zoom. Enlarging the hit box with a
// transparent pseudo-element keeps the dot grabbable when zoomed out.
const sourceHandleClass =
  "z-10 size-2.5 border-2 border-background after:absolute after:-inset-1 after:rounded-full after:content-['']";

export function LogicNode({ id, type, data, selected }: NodeProps<FlowNode>) {
  const nodeType =
    type && type.startsWith('logic-')
      ? (type as Extract<FlowNodeType, `logic-${string}`>)
      : 'logic-and';
  const meta = LOGIC_LABELS[nodeType];
  const visual = useRunNodeVisual(id);
  const active = visual === 'active';
  const visited = visual === 'visited';
  const failed = visual === 'error';
  const operandCount = data.gate?.operands.length ?? 0;
  const isXor = nodeType === 'logic-xor';
  const branches = isXor ? (data.gate?.branches ?? []) : [];
  const incoming = useEditorSelector(
    (snapshot) =>
      snapshot.context.doc.edges.filter(
        (edge) => !edge.data?.disabled && edge.target === id,
      ).length,
  );
  const isJoin = !isXor && nodeType !== 'logic-not' && incoming > 1;
  const subtitle = isXor
    ? meta.description
    : isJoin
      ? `join · ${incoming} 个输入${operandCount > 0 ? ` · ${operandCount} 个条件` : ''}`
      : `${operandCount} 个条件 · ${meta.description}`;
  const branchLeft = (index: number, total: number) =>
    `${((index + 1) / (total + 1)) * 100}%`;

  return (
    <div
      className={cn(
        'group relative w-37.5 rounded-lg border bg-card text-card-foreground shadow-sm transition',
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
      <Handle
        type="target"
        position={Position.Top}
        id="in"
        className="size-2.5 border-2 border-background bg-primary"
      />

      <div className="flex items-start justify-between gap-2 px-3 py-2">
        <div className="min-w-0">
          <span className="inline-flex rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300">
            {meta.badge}
          </span>
          <div className="mt-1 truncate text-sm font-medium">{data.label}</div>
          <div className="mt-0.5 text-[11px] text-muted-foreground">
            {subtitle}
          </div>
        </div>
        <div className="flex items-center gap-0.5">
          <NodeAddButton
            id={id}
            sourceHandle={isXor ? 'out:else' : 'out:true'}
          />
          <NodeDeleteButton id={id} />
        </div>
      </div>

      {isXor ? (
        <>
          <div className="relative h-4 border-t px-2 pt-0.5 text-[10px] text-muted-foreground">
            {branches.map((branch, index) => (
              <span
                key={branch.key}
                className="absolute max-w-16 -translate-x-1/2 truncate"
                style={{
                  left: branchLeft(index, branches.length + 1),
                }}
              >
                {branch.label ?? branch.key}
              </span>
            ))}
            {branches.length === 0 && (
              <span className="absolute left-1/2 -translate-x-1/2">分支</span>
            )}
            <span
              className="absolute -translate-x-1/2 text-muted-foreground/70"
              style={{ left: branchLeft(branches.length, branches.length + 1) }}
            >
              else
            </span>
          </div>
          {branches.map((branch, index) => (
            <Handle
              key={branch.key}
              type="source"
              position={Position.Bottom}
              id={`out:branch:${branch.key}`}
              title={branch.label ?? branch.key}
              style={{ left: branchLeft(index, branches.length + 1) }}
              className={cn(sourceHandleClass, 'bg-sky-500')}
            />
          ))}
          <Handle
            type="source"
            position={Position.Bottom}
            id="out:else"
            title="兜底分支"
            style={{ left: branchLeft(branches.length, branches.length + 1) }}
            className={cn(sourceHandleClass, 'bg-muted-foreground')}
          />
        </>
      ) : (
        <>
          <div className="relative h-4 border-t px-2 pt-0.5 text-[10px] text-muted-foreground">
            <span className="absolute -translate-x-1/2" style={{ left: '32%' }}>
              true
            </span>
            <span className="absolute -translate-x-1/2" style={{ left: '68%' }}>
              false
            </span>
          </div>
          <Handle
            type="source"
            position={Position.Bottom}
            id="out:true"
            title="条件为真"
            style={{ left: '32%' }}
            className={cn(sourceHandleClass, 'bg-emerald-500')}
          />
          <Handle
            type="source"
            position={Position.Bottom}
            id="out:false"
            title="条件为假"
            style={{ left: '68%' }}
            className={cn(sourceHandleClass, 'bg-rose-500')}
          />
        </>
      )}
    </div>
  );
}
