import { useState, useCallback } from 'react';
import { type OnConnect, type OnEdgesChange, type OnNodesChange, type Node, ReactFlow, addEdge } from '@xyflow/react';
import '@xyflow/react/style.css';

type TextNode = Node<{ label: string }>

const initialNodes = [
  { id: 'n1', position: { x: 0, y: 0 }, data: { label: 'Node 1' } },
  { id: 'n2', position: { x: 0, y: 100 }, data: { label: 'Node 2' } },
];
const initialEdges = [{ id: 'n1-n2', source: 'n1', target: 'n2' }];

export function Mindmap() {
  const [nodes, setNodes] = useState(initialNodes);
  const [edges, setEdges] = useState(initialEdges);

  const onNodesChange = useCallback<OnNodesChange<TextNode>>((changes) => setNodes((nodesSnapshot) => changes.applyTo(nodesSnapshot)), []);
  const onEdgesChange = useCallback<OnEdgesChange>((changes) => setEdges((edgesSnapshot) => changes.applyTo(edgesSnapshot)), []);
  const onConnect = useCallback<OnConnect>((params) => setEdges((edgesSnapshot) => addEdge(params, edgesSnapshot)), []);

  return (
    <div style={{ width: '100vw', height: '100vh' }}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        fitView
      />
    </div>
  );
}
