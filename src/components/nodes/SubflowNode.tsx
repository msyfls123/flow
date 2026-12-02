import type { NodeProps } from '@xyflow/react';
import type { FlowNode } from '@/core/model';
import { NodeShell } from './NodeShell';

export function SubflowNode({ id, data, selected }: NodeProps<FlowNode>) {
  return (
    <NodeShell
      id={id}
      label={data.label}
      badge="Subflow"
      subtitle="子流程容器"
      tone="violet"
      dashed
      selected={selected}
      showTarget
      showSource
      showError
      addHandle="out"
    />
  );
}
