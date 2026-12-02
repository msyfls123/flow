import type { CustomEdge } from '@/components/edges/types';
import { Button } from '@/components/ui/button';
import { BaseEdge, EdgeLabelRenderer, getBezierPath, useReactFlow, type EdgeProps } from '@xyflow/react';
import { memo } from 'react';

function CustomEdgeComp({ id, sourceX, sourceY, targetX, targetY }: EdgeProps<CustomEdge>) {
  const { deleteElements } = useReactFlow()
  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    targetX,
    targetY,
  });

  return (
    <>
      <BaseEdge id={id} path={edgePath} />
      <EdgeLabelRenderer>
        <button
          style={{
            position: 'absolute',
            transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
            pointerEvents: 'all',
          }}
          className="nodrap nopan"
          onClick={() => deleteElements({ edges: [{ id }] })}
        >delete</button>
      </EdgeLabelRenderer>
    </>
  );
}

export const CustomEdgeComponent = memo(CustomEdgeComp)
