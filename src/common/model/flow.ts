import type { Viewport } from '@xyflow/react';
import type { FlowEdge } from './edge';
import type { FlowNode } from './node';
import type { ValueType } from './port';

export type FlowId = string;

export interface FlowMeta {
  title: string;
  description?: string;
  tags: string[];
  ownerId?: string;
  createdAt: number;
  updatedAt: number;
}

export interface FlowSettings {
  direction: 'TB' | 'LR';
  allowCycles: boolean;
  maxSteps: number;
  layout: {
    engine: 'd3-hierarchy';
    nodeGap: number;
    rankGap: number;
    componentGap: number;
  };
}

export interface VariableDef {
  key: string;
  type: ValueType;
  defaultValue?: unknown;
  description?: string;
  secretRef?: string;
}

export interface FlowDocument {
  schemaVersion: 1;
  id: FlowId;
  version: number;
  meta: FlowMeta;
  variables: VariableDef[];
  nodes: FlowNode[];
  edges: FlowEdge[];
  viewport: Viewport;
  settings: FlowSettings;
}

export interface FlowContext {
  runId: string;
  flowId: string;
  vars: Record<string, unknown>;
  meta: {
    startedAt: number;
    step: number;
    outcome?: 'success' | 'failure';
    /** Node that raised the last action/timeout error. */
    errorNodeId?: string;
  };
}

export interface FlowSummary {
  id: string;
  title: string;
  description?: string;
  tags: string[];
  ownerId?: string;
  version: number;
  nodeCount: number;
  edgeCount: number;
  updatedAt: number;
  thumbnailUrl?: string;
  lastRunStatus?: string;
}

export interface ListQuery {
  query?: string;
  tag?: string;
  cursor?: string;
  limit?: number;
}

export interface Page<T> {
  items: T[];
  nextCursor?: string;
  total?: number;
}
