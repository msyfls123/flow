import type { XYPosition } from '@xyflow/react';
import type { FlowEdge } from './edge';
import type { FlowDocument } from './flow';
import type { FlowNode, FlowNodeData, FlowNodeType } from './node';
import { createNodeId } from './ids';

export const DEMO_FLOW_ID = 'demo';

export const NODE_TYPE_LABELS: Record<FlowNodeType, string> = {
  start: '开始',
  end: '结束',
  task: '任务',
  subflow: '子流程',
  'logic-and': 'AND',
  'logic-or': 'OR',
  'logic-xor': 'XOR',
  'logic-not': 'NOT',
};

export function createNodeData(type: FlowNodeType): FlowNodeData {
  switch (type) {
    case 'start':
      return { label: '开始' };
    case 'end':
      return {
        label: '结束',
        execution: { kind: 'final', outcome: 'success' },
      };
    case 'task':
      return {
        label: '任务',
        execution: { kind: 'instant', steps: [] },
      };
    case 'subflow':
      return {
        label: '子流程',
        execution: { kind: 'instant', steps: [] },
      };
    case 'logic-and':
    case 'logic-or':
    case 'logic-xor':
    case 'logic-not':
      return {
        label: NODE_TYPE_LABELS[type],
        gate: { operands: [] },
      };
  }
}

export function createNode(type: FlowNodeType, position: XYPosition): FlowNode {
  return {
    id: createNodeId(),
    type,
    position,
    data: createNodeData(type),
    selected: true,
  };
}

export interface CreateDefaultDocumentOptions {
  id?: string;
  version?: number;
  title?: string;
  now?: number;
}

/**
 * Deterministic starter document. The `now` option lets the server and client
 * render an identical initial snapshot before localStorage is hydrated.
 */
export function createDefaultDocument(
  options: CreateDefaultDocumentOptions = {},
): FlowDocument {
  const {
    id = DEMO_FLOW_ID,
    version = 0,
    title = '未命名流程',
    now = Date.now(),
  } = options;

  const start: FlowNode = {
    id: 'start',
    type: 'start',
    position: { x: 0, y: 0 },
    data: { label: '开始' },
  };
  const task: FlowNode = {
    id: 'task',
    type: 'task',
    position: { x: 0, y: 140 },
    data: {
      label: '任务',
      execution: { kind: 'instant', steps: [] },
    },
  };
  const end: FlowNode = {
    id: 'end',
    type: 'end',
    position: { x: 0, y: 280 },
    data: {
      label: '结束',
      execution: { kind: 'final', outcome: 'success' },
    },
  };

  const edges: FlowEdge[] = [
    {
      id: 'e_start_task',
      source: 'start',
      target: 'task',
      sourceHandle: 'out',
      targetHandle: 'in',
      type: 'custom',
    },
    {
      id: 'e_task_end',
      source: 'task',
      target: 'end',
      sourceHandle: 'out',
      targetHandle: 'in',
      type: 'custom',
    },
  ];

  return {
    schemaVersion: 1,
    id,
    version,
    meta: {
      title,
      tags: [],
      createdAt: now,
      updatedAt: now,
    },
    variables: [],
    nodes: [start, task, end],
    edges,
    viewport: { x: 0, y: 0, zoom: 1 },
    settings: {
      direction: 'TB',
      allowCycles: false,
      maxSteps: 1000,
      layout: {
        engine: 'd3-hierarchy',
        nodeGap: 40,
        rankGap: 80,
        componentGap: 120,
      },
    },
  };
}

/**
 * React Flow keeps selection, drag and measurement state on nodes. They are
 * editor-only and must not be written to storage.
 */
export function sanitizeDocumentForStorage(doc: FlowDocument): FlowDocument {
  return {
    ...doc,
    nodes: doc.nodes.map((node) => {
      const {
        selected: _selected,
        dragging: _dragging,
        measured: _measured,
        ...rest
      } = node;
      return rest as FlowNode;
    }),
    edges: doc.edges.map((edge) => {
      const { selected: _selected, ...rest } = edge;
      return rest as FlowEdge;
    }),
  };
}
