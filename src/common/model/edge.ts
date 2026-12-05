import type { Edge } from '@xyflow/react';

export type EdgeData = {
  label?: string;
  condition?: string;
  priority?: number;
  disabled?: boolean;
} & Record<string, unknown>;

export type FlowEdge = Edge<EdgeData, 'custom'>;
