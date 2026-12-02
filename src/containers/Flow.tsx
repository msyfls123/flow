import { useEffect } from 'react';
import {
  Background,
  ConnectionLineType,
  Controls,
  MiniMap,
  Panel,
  ReactFlow,
} from '@xyflow/react';
import { EditorToolbar } from '@/components/canvas/EditorToolbar';
import { edgeTypes } from '@/components/edges';
import { nodeTypes } from '@/components/nodes';
import {
  loadInitialDocument,
  useEditorActorRef,
  useEditorSelector,
} from '@/stores';

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : '无法读取本地流程';
}

export function Flow() {
  const actorRef = useEditorActorRef();
  const doc = useEditorSelector((snapshot) => snapshot.context.doc);
  const hydrated = useEditorSelector((snapshot) => snapshot.context.hydrated);

  useEffect(() => {
    let cancelled = false;

    loadInitialDocument()
      .then((initialDocument) => {
        if (!cancelled) {
          actorRef.send({ type: 'HYDRATE', doc: initialDocument });
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          actorRef.send({
            type: 'HYDRATE_ERROR',
            message: errorMessage(error),
          });
        }
      });

    const flush = () => actorRef.send({ type: 'FLUSH_SAVE' });
    window.addEventListener('beforeunload', flush);

    return () => {
      cancelled = true;
      window.removeEventListener('beforeunload', flush);
      actorRef.send({ type: 'FLUSH_SAVE' });
    };
  }, [actorRef]);

  if (!hydrated) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-background text-sm text-muted-foreground">
        正在读取本地流程…
      </div>
    );
  }

  return (
    <div className="h-screen w-screen overflow-hidden bg-background">
      <ReactFlow
        nodes={doc.nodes}
        edges={doc.edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={(changes) =>
          actorRef.send({
            type: 'NODES_CHANGE',
            changes: changes.toArray(),
          })
        }
        onEdgesChange={(changes) =>
          actorRef.send({
            type: 'EDGES_CHANGE',
            changes: changes.toArray(),
          })
        }
        onConnect={(connection) =>
          actorRef.send({ type: 'CONNECT', connection })
        }
        defaultEdgeOptions={{ type: 'custom' }}
        connectionLineType={ConnectionLineType.SmoothStep}
        fitView
        snapToGrid
        snapGrid={[16, 16]}
        minZoom={0.2}
        maxZoom={2}
        deleteKeyCode={['Backspace', 'Delete']}
        className="bg-muted/20"
      >
        <Background gap={16} />
        <Controls position="bottom-right" />
        <MiniMap position="bottom-left" pannable zoomable />
        <Panel position="top-left">
          <EditorToolbar />
        </Panel>
      </ReactFlow>
    </div>
  );
}
