import type { NodeProps } from '@xyflow/react';
import type { FlowNode } from '@/core/model';
import { NodeShell } from './NodeShell';

function executionLabel(data: FlowNode['data']): string {
  const execution = data.execution;
  if (!execution) return '即时节点';
  switch (execution.kind) {
    case 'instant':
      return '即时节点';
    case 'invoke':
      return `动作 · ${execution.invoke.type}`;
    case 'wait':
      return `等待 · ${execution.wait.kind}`;
    case 'final':
      return `结束 · ${execution.outcome}`;
  }
}

export function TaskNode({ id, data, selected }: NodeProps<FlowNode>) {
  return (
    <NodeShell
      id={id}
      label={data.label}
      badge="Task"
      subtitle={executionLabel(data)}
      tone="blue"
      selected={selected}
      showTarget
      showSource
      showError
      addHandle="out"
    />
  );
}
