import type { Node, Edge } from '@xyflow/react';

export type CustomEdge = Edge<{ value: number }, 'custom'>;

export type AppEdge = CustomEdge
