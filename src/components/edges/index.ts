import type { EdgeTypes } from '@xyflow/react';
import { CustomEdgeComponent } from './CustomEdge';

export const edgeTypes = {
  custom: CustomEdgeComponent,
} satisfies EdgeTypes;
