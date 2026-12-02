import type { FlowNode } from './node';

export type ValueType =
  | 'string'
  | 'number'
  | 'boolean'
  | 'object'
  | 'file'
  | 'any';

export interface PortSpec {
  id: string;
  label: string;
  type: ValueType;
  required?: boolean;
  description?: string;
}

export interface HandleSpec {
  id: string;
  kind: 'source' | 'target';
  type: ValueType;
  label?: string;
  maxEdges?: number;
}

export interface NodeContract {
  inputs: PortSpec[];
  outputs: PortSpec[];
}

/**
 * Defines whether a source port value can be consumed by a target port.
 */
export function isAssignable(source: ValueType, target: ValueType): boolean {
  if (target === 'any') return true;
  if (source === 'any') return false;
  if (source === target) return true;
  if (source === 'file' && target === 'object') return true;
  return false;
}

/**
 * Ports are derived from node type and execution mode. They are never persisted
 * separately, so the document can't drift away from the runtime contract.
 */
export function getHandles(node: FlowNode): HandleSpec[] {
  switch (node.type) {
    case 'start':
      // Multiple branches are allowed; all but one must carry a condition.
      return [{ id: 'out', kind: 'source', type: 'any', label: '输出' }];

    case 'end':
      return [{ id: 'in', kind: 'target', type: 'any', label: '输入' }];

    case 'subflow':
      return [
        { id: 'in', kind: 'target', type: 'any', label: '输入' },
        { id: 'out', kind: 'source', type: 'any', label: '完成', maxEdges: 1 },
        { id: 'out:error', kind: 'source', type: 'object', label: '错误', maxEdges: 1 },
      ];

    case 'logic-and':
    case 'logic-or':
      // Multiple inputs are supported as a fork/join boundary. The compiler
      // waits for all branches (AND) or the first branch (OR) before leaving.
      return [
        { id: 'in', kind: 'target', type: 'any', label: '输入' },
        { id: 'out:true', kind: 'source', type: 'boolean', label: '真', maxEdges: 1 },
        { id: 'out:false', kind: 'source', type: 'boolean', label: '假', maxEdges: 1 },
      ];

    case 'logic-not':
      return [
        { id: 'in', kind: 'target', type: 'any', label: '输入', maxEdges: 1 },
        { id: 'out:true', kind: 'source', type: 'boolean', label: '真', maxEdges: 1 },
        { id: 'out:false', kind: 'source', type: 'boolean', label: '假', maxEdges: 1 },
      ];

    case 'logic-xor': {
      const branches = node.data.gate?.branches ?? [];
      return [
        { id: 'in', kind: 'target', type: 'any', label: '输入', maxEdges: 1 },
        ...branches.map((branch) => ({
          id: `out:branch:${branch.key}`,
          kind: 'source' as const,
          type: 'any' as const,
          label: branch.label ?? branch.key,
          maxEdges: 1,
        })),
        { id: 'out:else', kind: 'source', type: 'any', label: '兜底', maxEdges: 1 },
      ];
    }

    case 'task': {
      const handles: HandleSpec[] = [
        { id: 'in', kind: 'target', type: 'any', label: '输入' },
        // Multiple `out` edges are allowed as long as every edge except one
        // carries a condition. The fan-out rule is enforced by validation.
        { id: 'out', kind: 'source', type: 'any', label: '输出' },
        { id: 'out:error', kind: 'source', type: 'object', label: '错误', maxEdges: 1 },
      ];

      const execution = node.data.execution;
      if (execution?.kind === 'wait' && execution.wait.kind !== 'delay') {
        for (const event of execution.wait.events) {
          handles.push({
            id: `out:event:${event.name}`,
            kind: 'source',
            type: 'any',
            label: event.label ?? event.name,
            maxEdges: 1,
          });
        }
        if (execution.wait.timeoutMs) {
          handles.push({
            id: 'out:timeout',
            kind: 'source',
            type: 'any',
            label: '超时',
            maxEdges: 1,
          });
        }
      }

      return handles;
    }

    default:
      return [
        { id: 'in', kind: 'target', type: 'any', label: '输入' },
        { id: 'out', kind: 'source', type: 'any', label: '输出' },
      ];
  }
}

export function getNodeContract(node: FlowNode): NodeContract {
  const handles = getHandles(node);
  return {
    inputs: handles
      .filter((handle) => handle.kind === 'target')
      .map((handle) => ({
        id: handle.id,
        label: handle.label ?? handle.id,
        type: handle.type,
        required: true,
      })),
    outputs: handles
      .filter((handle) => handle.kind === 'source')
      .map((handle) => ({
        id: handle.id,
        label: handle.label ?? handle.id,
        type: handle.type,
      })),
  };
}
