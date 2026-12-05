import type { NodeProps } from '@xyflow/react';
import type { FlowNode } from '@/common/model';
import { NodeShell } from './NodeShell';

export function StartNode({ id, data, selected }: NodeProps<FlowNode>) {
  return (
    <NodeShell
      id={id}
      label={data.label}
      badge="Start"
      subtitle="流程入口"
      tone="emerald"
      compact
      selected={selected}
      showTarget={false}
      showSource
      addHandle="out"
    />
  );
}
