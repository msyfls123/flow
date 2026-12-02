import { useEffect, useState } from 'react';
import {
  Background,
  ConnectionLineType,
  Controls,
  MiniMap,
  Panel,
  ReactFlow,
} from '@xyflow/react';
import { Inspector } from '@/components/canvas/Inspector';
import { EditorToolbar } from '@/components/canvas/EditorToolbar';
import { edgeTypes } from '@/components/edges';
import { nodeTypes } from '@/components/nodes';
import { NODE_TYPE_LABELS } from '@/core/model';
import {
  CONNECTABLE_NODE_TYPES,
  validateConnection,
  validateConnectionSource,
} from '@/core/validation';
import {
  loadInitialDocument,
  useEditorActorRef,
  useEditorSelector,
} from '@/stores';

interface PendingConnection {
  sourceId: string;
  sourceHandle: string;
  position: { x: number; y: number };
  client: { x: number; y: number };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : '无法读取本地流程';
}

function clientPoint(event: MouseEvent | TouchEvent): { x: number; y: number } {
  if ('clientX' in event) {
    return { x: event.clientX, y: event.clientY };
  }
  const touch = event.touches[0] ?? event.changedTouches[0];
  return { x: touch?.clientX ?? 0, y: touch?.clientY ?? 0 };
}

export function Flow() {
  const actorRef = useEditorActorRef();
  const doc = useEditorSelector((snapshot) => snapshot.context.doc);
  const hydrated = useEditorSelector((snapshot) => snapshot.context.hydrated);
  const [pendingConnection, setPendingConnection] =
    useState<PendingConnection | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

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

  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(null), 3500);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target?.closest(
          'input, textarea, select, [contenteditable="true"]',
        )
      ) {
        return;
      }

      if (event.key === 'Escape') {
        setPendingConnection(null);
        return;
      }

      const modifier = event.metaKey || event.ctrlKey;
      if (!modifier) return;

      const key = event.key.toLowerCase();
      if (key === 'z') {
        event.preventDefault();
        actorRef.send({ type: event.shiftKey ? 'REDO' : 'UNDO' });
      } else if (key === 'y') {
        event.preventDefault();
        actorRef.send({ type: 'REDO' });
      } else if (key === 's') {
        event.preventDefault();
        actorRef.send({ type: 'FLUSH_SAVE' });
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [actorRef]);

  if (!hydrated) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-background text-sm text-muted-foreground">
        正在读取本地流程…
      </div>
    );
  }

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-background">
      <div className="relative min-w-0 flex-1">
        <ReactFlow
          nodes={doc.nodes}
          edges={doc.edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          isValidConnection={(connection) =>
            validateConnection(doc, connection).ok
          }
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
          onConnectEnd={(event, state) => {
            const fromNode = state.fromNode;
            const fromHandle = state.fromHandle;
            const sourceHandle = fromHandle?.id;
            if (!fromNode || fromHandle?.type !== 'source' || !sourceHandle) {
              return;
            }

            if (state.toNode) {
              if (state.isValid === false) {
                const validation = validateConnection(doc, {
                  source: fromNode.id,
                  target: state.toNode.id,
                  sourceHandle,
                  targetHandle: state.toHandle?.id ?? null,
                });
                if (!validation.ok) setFeedback(validation.message);
              }
              return;
            }

            const sourceCheck = validateConnectionSource(
              doc,
              fromNode.id,
              sourceHandle,
            );
            if (!sourceCheck.ok) {
              setFeedback(sourceCheck.message);
              return;
            }

            const drop = state.to;
            if (!drop) return;

            setPendingConnection({
              sourceId: fromNode.id,
              sourceHandle,
              position: { x: drop.x - 95, y: drop.y - 32 },
              client: clientPoint(event),
            });
          }}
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

        {pendingConnection && (
          <>
            <div
              className="fixed inset-0 z-40"
              onClick={() => setPendingConnection(null)}
            />
            <div
              className="fixed z-50 w-52 -translate-x-1/2 rounded-lg border bg-card p-2 text-card-foreground shadow-xl"
              style={{
                left: pendingConnection.client.x,
                top: pendingConnection.client.y + 12,
              }}
            >
              <div className="px-2 pb-1 text-[10px] uppercase tracking-wide text-muted-foreground">
                创建并连接
              </div>
              {CONNECTABLE_NODE_TYPES.map((nodeType) => (
                <button
                  key={nodeType}
                  type="button"
                  className="block w-full rounded px-2 py-1 text-left text-xs hover:bg-muted"
                  onClick={() => {
                    actorRef.send({
                      type: 'NODE_ADD_CONNECTED',
                      sourceId: pendingConnection.sourceId,
                      sourceHandle: pendingConnection.sourceHandle,
                      nodeType,
                      position: pendingConnection.position,
                    });
                    setPendingConnection(null);
                  }}
                >
                  {NODE_TYPE_LABELS[nodeType]}
                </button>
              ))}
            </div>
          </>
        )}

        {feedback && (
          <div className="pointer-events-none fixed left-1/2 top-6 z-50 -translate-x-1/2 rounded border border-destructive/40 bg-card px-3 py-2 text-xs text-destructive shadow-lg">
            {feedback}
          </div>
        )}
      </div>

      <Inspector />
    </div>
  );
}
