import { Handle, NodeResizer, NodeToolbar, Position, type NodeProps } from "@xyflow/react";

export function OrNode({ data, selected }: NodeProps) {
  return (
    <>
      <NodeResizer minWidth={100} minHeight={30} isVisible={selected} />
      <NodeToolbar
        position={Position.Right}
        className="flex flex-col"
      >
        <button>delete</button>
        <button>copy</button>
        <button>expand</button>
      </NodeToolbar>
      <div className="or-node border-2 p-1">
        Or
      </div>
       <Handle type="target" position={Position.Top} />
       <Handle type="source" position={Position.Bottom} />
    </>
  )
}
