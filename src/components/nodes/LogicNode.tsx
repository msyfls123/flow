import { Handle, Position, type NodeProps } from '@xyflow/react';
import type { FlowNode, FlowNodeType } from '@/core/model';
import { cn } from '@/lib/utils';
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

export function LogicNode({ id, type, data, selected }: NodeProps<FlowNode>) {
  const nodeType =
    type && type.startsWith('logic-')
      ? (type as Extract<FlowNodeType, `logic-${string}`>)
      : 'logic-and';
  const meta = LOGIC_LABELS[nodeType];
  const operandCount = data.gate?.operands.length ?? 0;
  const isXor = nodeType === 'logic-xor';

  return (
    <div
      className={cn(
        'group relative w-37.5 rounded-lg border bg-card text-card-foreground shadow-sm transition',
        selected && 'ring-2 ring-primary ring-offset-2 ring-offset-background',
      )}
    >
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
            {isXor ? meta.description : `${operandCount} 个条件 · ${meta.description}`}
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
          <Handle
            type="source"
            position={Position.Bottom}
            id="out:else"
            className="size-2.5 border-2 border-background bg-primary"
          />
          <div className="border-t px-3 py-1 text-center text-[10px] text-muted-foreground">
            else
          </div>
        </>
      ) : (
        <>
          <Handle
            type="source"
            position={Position.Bottom}
            id="out:true"
            style={{ left: '32%' }}
            className="size-2.5 border-2 border-background bg-emerald-500"
          />
          <Handle
            type="source"
            position={Position.Bottom}
            id="out:false"
            style={{ left: '68%' }}
            className="size-2.5 border-2 border-background bg-rose-500"
          />
          <div className="flex justify-between border-t px-4 py-1 text-[10px] text-muted-foreground">
            <span>true</span>
            <span>false</span>
          </div>
        </>
      )}
    </div>
  );
}
