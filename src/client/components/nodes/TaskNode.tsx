import type { NodeProps } from '@xyflow/react';
import type { FlowNode } from '@/common/model';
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
  const execution = data.execution;
  const wait = execution?.kind === 'wait' ? execution.wait : undefined;
  const isEventWait = wait != null && wait.kind !== 'delay';
  const sourceHandles =
    wait && wait.kind !== 'delay'
      ? [
          ...wait.events.map((event) => ({
            id: `out:event:${event.name}`,
            label: event.label ?? event.name,
            tone: 'sky' as const,
          })),
          ...(wait.timeoutMs
            ? [{ id: 'out:timeout', label: '超时', tone: 'amber' as const }]
            : []),
        ]
      : undefined;

  const skipped = Boolean(data.ui?.skip);
  const subtitle = skipped
    ? `已跳过 · ${executionLabel(data)}`
    : wait && wait.kind !== 'delay'
      ? `等待 · ${wait.kind} · ${wait.events.length} 个事件`
      : executionLabel(data);

  return (
    <NodeShell
      id={id}
      label={data.label}
      badge="Task"
      subtitle={subtitle}
      tone="blue"
      selected={selected}
      showTarget
      showSource={!isEventWait}
      showError={wait == null}
      addHandle={isEventWait ? undefined : 'out'}
      sourceHandles={sourceHandles}
    />
  );
}
