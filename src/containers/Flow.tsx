import { useState, useCallback } from 'react';
import {
  type OnConnect, type OnEdgesChange, type OnNodesChange, type Node, type Edge,
  ReactFlow, addEdge,
  Controls, Background,
  useReactFlow,
  Panel,
  ConnectionLineType,

} from '@xyflow/react';
import { Button } from '@/components/ui/button';
import { nodeTypes } from '@/components/nodes';
import { edgeTypes } from '@/components/edges';

const edgeOptions = {
  type: 'custom',
};

const connectionLineStyle = { type: 'custom' };

let nodeId = 0;

const initialNodes = [
  { id: 'n1', position: { x: 0, y: 0 }, data: { label: 'Node 1' } },
  { id: 'n2', position: { x: 0, y: 100 }, data: { label: 'Node 2' } },
  { id: 'or1', position: { x: 0, y: 200 }, type: 'logic-or', data: {} },
];
const initialEdges = [{ id: 'n1-n2', source: 'n1', target: 'n2' }];

export function Flow() {
  const reactFlowInstance = useReactFlow();
  // const [nodes, setNodes] = useState<Node[]>(initialNodes);
  // const [edges, setEdges] = useState<Edge[]>(initialEdges);

  // const onNodesChange: OnNodesChange = useCallback((changes) => setNodes((nodesSnapshot) => changes.applyTo(nodesSnapshot)), []);
  // const onEdgesChange = useCallback<OnEdgesChange>((changes) => setEdges((edgesSnapshot) => changes.applyTo(edgesSnapshot)), []);
  // const onConnect = useCallback<OnConnect>((params) => {
  //   console.log(params)
  //   setEdges((edgesSnapshot) => {
  //     console.log({ edgesSnapshot })
  //     return addEdge({ ...params, type: 'custom' }, edgesSnapshot)
  //   })
  // }, []);

  const onClick = useCallback(() => {
      const id = `${++nodeId}`;
      const newNode = {
        id,
        position: {
          x: Math.random() * 500,
          y: Math.random() * 500,
        },
        data: {
          label: `Node ${id}`,
        },
      };
      reactFlowInstance.addNodes(newNode);
    }, []);

  return (
    <div className='w-screen h-screen overflow-hidden'>
      <ReactFlow
        defaultNodes={initialNodes}
        nodeTypes={nodeTypes}
        defaultEdges={initialEdges}
        edgeTypes={edgeTypes}
        defaultEdgeOptions={edgeOptions}
        onConnectStart={(e, node) => console.log(node)}
        connectionLineType={ConnectionLineType.SmoothStep}
        // onNodesChange={onNodesChange}
        // onEdgesChange={onEdgesChange}
        // onConnect={onConnect}
        fitView
      >
        <Background />
        <Controls position="bottom-right">
          <Button>test</Button>
        </Controls>
        <Panel position='top-left'>
          <button onClick={onClick} className="btn-add">
                  add node
          </button>
        </Panel>
      </ReactFlow>
    </div>
  );
}
