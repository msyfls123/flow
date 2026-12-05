import type { NodeProps } from '@xyflow/react';
import type { FlowNode } from '@/common/model';
import { NodeShell } from './NodeShell';

export function EndNode({ id, data, selected }: NodeProps<FlowNode>) {
  const outcome =
    data.execution?.kind === 'final' ? data.execution.outcome : undefined;

  return (
    <NodeShell
      id={id}
      label={data.label}
      badge="End"
      subtitle={outcome === 'failure' ? '失败结束' : '流程结束'}
      tone="rose"
      compact
      selected={selected}
      showTarget
      showSource={false}
    />
  );
}
