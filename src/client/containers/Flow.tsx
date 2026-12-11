import { useCallback, useEffect, useMemo, useState } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import {
  Background,
  ConnectionLineType,
  Controls,
  MiniMap,
  Panel,
  ReactFlow,
  useReactFlow,
} from '@xyflow/react';
import { Inspector, InspectorContent } from '@/client/components/canvas/Inspector';
import { EditorToolbar } from '@/client/components/canvas/EditorToolbar';
import { RunPanel } from '@/client/components/canvas/RunPanel';
import { VersionBar } from '@/client/components/canvas/VersionBar';
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerTitle,
} from '@/client/components/ui/drawer';
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/client/components/ui/tabs';
import { useIsMobile } from '@/client/hooks/useIsMobile';
import { useEditorViewport } from '@/client/hooks/useEditorViewport';
import {
  collectActiveNodeIds,
  RunHighlightProvider,
} from '@/client/components/canvas/RunHighlight';
import { edgeTypes } from '@/client/components/edges';
import { nodeTypes } from '@/client/components/nodes';
import {
  NODE_TYPE_LABELS,
  type FlowDocument,
  type FlowEdge,
  type FlowNode,
} from '@/common/model';
import { FlowUnauthorizedError } from '@/client/persistence';
import { compileFlow } from '@/common/compiler';
import {
  CONNECTABLE_NODE_TYPES,
  validateConnection,
  validateConnectionSource,
} from '@/common/validation';
import {
  applyNodesChange,
  loadInitialDocument,
  useEditorActorRef,
  useEditorSelector,
} from '@/client/stores';

interface PendingConnection {
  sourceId: string;
  sourceHandle: string;
  position: { x: number; y: number };
  client: { x: number; y: number };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : '无法读取流程';
}

function clientPoint(event: MouseEvent | TouchEvent): { x: number; y: number } {
  if ('clientX' in event) {
    return { x: event.clientX, y: event.clientY };
  }
  const touch = event.touches[0] ?? event.changedTouches[0];
  return { x: touch?.clientX ?? 0, y: touch?.clientY ?? 0 };
}

function isDescendantNode(
  doc: FlowDocument,
  candidateId: string,
  ancestorId: string,
): boolean {
  let current = doc.nodes.find((node) => node.id === candidateId)?.parentId;
  const seen = new Set<string>();
  while (current && !seen.has(current)) {
    if (current === ancestorId) return true;
    seen.add(current);
    current = doc.nodes.find((node) => node.id === current)?.parentId;
  }
  return false;
}

function depthOf(doc: FlowDocument, node: FlowNode): number {
  let depth = 0;
  let parentId = node.parentId;
  const seen = new Set<string>();
  while (parentId && !seen.has(parentId)) {
    seen.add(parentId);
    depth += 1;
    parentId = doc.nodes.find((item) => item.id === parentId)?.parentId;
  }
  return depth;
}

function collapsedNodeIds(doc: FlowDocument): Set<string> {
  const byId = new Map(doc.nodes.map((node) => [node.id, node]));
  const hidden = new Set<string>();

  for (const node of doc.nodes) {
    let parentId = node.parentId;
    const seen = new Set<string>();
    while (parentId && !seen.has(parentId)) {
      seen.add(parentId);
      const parent = byId.get(parentId);
      if (parent?.data.ui?.collapsed) {
        hidden.add(node.id);
        break;
      }
      parentId = parent?.parentId;
    }
  }

  return hidden;
}

export function Flow({
  flowId,
  mode = 'demo',
}: {
  flowId?: string;
  mode?: 'demo' | 'cloud';
}) {
  const actorRef = useEditorActorRef();
  useEditorViewport();
  const doc = useEditorSelector((snapshot) => snapshot.context.doc);
  const hydrated = useEditorSelector((snapshot) => snapshot.context.hydrated);
  const layoutRev = useEditorSelector(
    (snapshot) => snapshot.context.layoutRev,
  );
  const lastRun = useEditorSelector((snapshot) => snapshot.context.lastRun);
  const fatalError = useEditorSelector(
    (snapshot) => snapshot.context.fatalError,
  );
  const activeNodeIds = useMemo(
    () => collectActiveNodeIds(lastRun?.value),
    [lastRun?.value],
  );
  const visitedNodeIds = useMemo(
    () => new Set(lastRun?.visited ?? []),
    [lastRun?.visited],
  );
  const { fitView, getIntersectingNodes } = useReactFlow<FlowNode, FlowEdge>();
  const isMobile = useIsMobile();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [mobileTab, setMobileTab] = useState<'inspector' | 'run'>('inspector');
  const [pendingConnection, setPendingConnection] =
    useState<PendingConnection | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [runOpen, setRunOpen] = useState(false);
  const [runRequest, setRunRequest] = useState(0);
  const [attachRunId, setAttachRunId] = useState<string | null>(null);
  const [versionMode, setVersionMode] = useState(false);
  const [previewDoc, setPreviewDoc] = useState<FlowDocument | null>(null);

  const startRun = useCallback(() => {
    if (versionMode) return;
    setPendingConnection(null);
    setAttachRunId(null);
    setRunOpen(true);
    setMobileTab('run');
    setMobileOpen(true);
    setRunRequest((value) => value + 1);
  }, [versionMode]);

  const openRun = useCallback(
    (runId: string) => {
      if (versionMode) return;
      setPendingConnection(null);
      setAttachRunId(runId);
      setRunOpen(true);
      setMobileTab('run');
      setMobileOpen(true);
    },
    [versionMode],
  );

  const closeRun = useCallback(() => {
    setRunOpen(false);
    setAttachRunId(null);
    setMobileTab('inspector');
    setPendingConnection(null);
    actorRef.send({ type: 'RUN_CLEAR' });
  }, [actorRef]);

  const openVersions = useCallback(() => {
    if (runOpen) return;
    setPendingConnection(null);
    setPreviewDoc(null);
    setVersionMode(true);
    setFeedback(null);
    actorRef.send({ type: 'RUN_CLEAR' });
  }, [actorRef, runOpen]);

  const cancelVersions = useCallback(() => {
    setVersionMode(false);
    setPreviewDoc(null);
  }, []);

  const applyVersion = useCallback(
    (doc: FlowDocument) => {
      actorRef.send({ type: 'DOC_REPLACE', doc });
      setVersionMode(false);
      setPreviewDoc(null);
      setFeedback(`已应用版本 v${doc.version}`);
    },
    [actorRef],
  );

  const editorLocked = runOpen || versionMode;

  const exportDefinition = useCallback(() => {
    const result = compileFlow(doc, { mode });
    if (!result.ok || !result.definition) {
      setFeedback(
        result.diagnostics.find((item) => item.severity === 'error')?.message ??
          '流程校验未通过，无法导出',
      );
      return;
    }

    const blob = new Blob([JSON.stringify(result.definition, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${doc.id || 'flow'}.xstate.json`;
    anchor.click();
    URL.revokeObjectURL(url);
    setFeedback('已导出 XState 配置');
  }, [doc]);

  useEffect(() => {
    let cancelled = false;

    loadInitialDocument(flowId)
      .then((initialDocument) => {
        if (!cancelled) {
          actorRef.send({ type: 'HYDRATE', doc: initialDocument });
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          if (error instanceof FlowUnauthorizedError) {
            window.location.href = `/auth/login?returnTo=${encodeURIComponent(
              window.location.pathname + window.location.search,
            )}`;
            return;
          }
          actorRef.send({
            type: 'HYDRATE_ERROR',
            message: errorMessage(error),
          });
        }
      });

    const flush = () => actorRef.send({ type: 'FLUSH_SAVE', urgent: true });
    window.addEventListener('beforeunload', flush);

    return () => {
      cancelled = true;
      window.removeEventListener('beforeunload', flush);
      actorRef.send({ type: 'FLUSH_SAVE', urgent: true });
    };
  }, [actorRef, flowId]);

  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(null), 3500);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  useEffect(() => {
    if (layoutRev === 0) return;
    const frame = window.requestAnimationFrame(() => {
      fitView({ padding: 0.2, duration: 250 });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [fitView, layoutRev]);

  const displayDoc = previewDoc ?? doc;
  const visible = useMemo(() => {
    const hidden = collapsedNodeIds(displayDoc);
    return {
      nodes: displayDoc.nodes.filter((node) => !hidden.has(node.id)),
      edges: displayDoc.edges.filter(
        (edge) => !hidden.has(edge.source) && !hidden.has(edge.target),
      ),
    };
  }, [displayDoc]);

  useEffect(() => {
    if (!previewDoc) return;
    const frame = window.requestAnimationFrame(() => {
      fitView({ padding: 0.2, duration: 250 });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [fitView, previewDoc]);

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
        if (versionMode) {
          cancelVersions();
          return;
        }
        setPendingConnection(null);
        return;
      }

      const modifier = event.metaKey || event.ctrlKey;
      if (!modifier) return;
      // Version preview is read-only; no run/save/undo shortcuts.
      if (versionMode) return;

      if (event.key === 'Enter') {
        event.preventDefault();
        startRun();
        return;
      }

      const key = event.key.toLowerCase();
      if (key === 's') {
        event.preventDefault();
        actorRef.send({ type: 'FLUSH_SAVE', urgent: true });
        return;
      }
      // Undo/redo are document edits; the run panel holds the edit lock.
      if (runOpen) return;
      if (key === 'z') {
        event.preventDefault();
        actorRef.send({ type: event.shiftKey ? 'REDO' : 'UNDO' });
      } else if (key === 'y') {
        event.preventDefault();
        actorRef.send({ type: 'REDO' });
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [actorRef, cancelVersions, runOpen, startRun, versionMode]);

  if (!hydrated) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-background text-sm text-muted-foreground">
        正在读取流程…
      </div>
    );
  }

  if (fatalError) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-background px-6">
        <div className="w-full max-w-md rounded-lg border bg-card p-6 text-card-foreground shadow-sm">
          <h1 className="text-base font-semibold">无法打开流程</h1>
          <p className="mt-2 text-sm text-muted-foreground">{fatalError}</p>
          <div className="mt-5 flex items-center gap-2">
            <a
              href="/"
              className="inline-flex items-center rounded bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90"
            >
              返回首页
            </a>
            <button
              type="button"
              className="inline-flex items-center rounded border px-3 py-1.5 text-xs font-medium hover:bg-muted"
              onClick={() => window.location.reload()}
            >
              重新加载
            </button>
            <a
              href="/playground"
              className="ml-auto text-xs text-muted-foreground underline-offset-4 hover:underline"
            >
              进入体验版
            </a>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-x-0 top-[var(--app-top,0px)] flex h-[var(--app-height,100dvh)] w-full overflow-hidden bg-background">
      <div className="relative min-w-0 flex-1">
        <RunHighlightProvider
          activeIds={activeNodeIds}
          visitedIds={visitedNodeIds}
          errorNodeId={lastRun?.errorNodeId}
          locked={editorLocked}
        >
        <ReactFlow
          nodes={visible.nodes}
          edges={visible.edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          nodesDraggable={!editorLocked}
          nodesConnectable={!editorLocked}
          edgesReconnectable={!editorLocked}
          elementsSelectable={!versionMode}
          isValidConnection={(connection) =>
            validateConnection(displayDoc, connection).ok
          }
          onNodesChange={(changes) => {
            if (versionMode) {
              const list = changes.toArray();
              setPreviewDoc((current) =>
                current ? applyNodesChange(current, list) : current,
              );
              return;
            }
            actorRef.send({
              type: 'NODES_CHANGE',
              changes: changes.toArray(),
            });
          }}
          onEdgesChange={(changes) => {
            if (versionMode) return;
            actorRef.send({
              type: 'EDGES_CHANGE',
              changes: changes.toArray(),
            });
          }}
          onConnect={(connection) => {
            if (versionMode) return;
            actorRef.send({ type: 'CONNECT', connection });
          }}
          onNodeDragStop={(_, node) => {
            const candidates = getIntersectingNodes(node, true)
              .filter(
                (candidate) =>
                  candidate.type === 'subflow' &&
                  candidate.id !== node.id &&
                  !isDescendantNode(doc, candidate.id, node.id),
              )
              .sort((a, b) => depthOf(doc, b) - depthOf(doc, a));
            const target = candidates[0];
            const targetParentId = target?.id ?? null;
            if ((node.parentId ?? null) === targetParentId) return;
            if (!targetParentId && !node.parentId) return;

            actorRef.send({
              type: 'NODE_REPARENT',
              nodeId: node.id,
              targetParentId,
              position: node.position,
            });
          }}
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
          deleteKeyCode={editorLocked ? null : ['Backspace', 'Delete']}
          className="bg-muted/20"
        >
          <Background gap={16} />
          <Controls position="bottom-right" />
          <MiniMap position="bottom-left" pannable zoomable />
          <Panel position="top-left" className="flex flex-col gap-2">
            <EditorToolbar
              mode={mode}
              runOpen={runOpen}
              versionMode={versionMode}
              onRun={startRun}
              onOpenRun={openRun}
              onOpenVersions={openVersions}
              onExport={exportDefinition}
            />
            {versionMode && (
              <VersionBar
                flowId={doc.id}
                currentVersion={doc.version}
                onPreview={setPreviewDoc}
                onApplied={applyVersion}
                onCancel={cancelVersions}
              />
            )}
          </Panel>
        </ReactFlow>
        </RunHighlightProvider>

        {!isMobile && (
          <RunPanel
            open={runOpen}
            runRequest={runRequest}
            attachRunId={attachRunId}
            onClose={closeRun}
            variant="floating"
          />
        )}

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

      {!isMobile && <Inspector locked={editorLocked} />}

      {isMobile && (
        <>
          <button
            type="button"
            className="fixed left-1/2 z-20 flex -translate-x-1/2 items-center gap-1.5 rounded-full border bg-card px-3 py-2 text-xs font-medium shadow-lg"
            style={{ bottom: 'calc(var(--app-bottom, 0px) + 0.75rem)' }}
            aria-label="打开属性与运行面板"
            title="属性 / 运行"
            onClick={() => {
              setMobileTab(runOpen ? 'run' : 'inspector');
              setMobileOpen(true);
            }}
          >
            <SlidersHorizontal className="size-4" />
            属性 / 运行
            {runOpen && (
              <span className="size-1.5 rounded-full bg-emerald-500" />
            )}
          </button>

          <Drawer
            open={mobileOpen}
            onOpenChange={setMobileOpen}
            modal={false}
            disablePointerDismissal
          >
            <DrawerContent
              side="bottom"
              backdrop={false}
              keepMounted
              className="z-50"
            >
              <Tabs
                value={mobileTab}
                onValueChange={(value) =>
                  setMobileTab(value as 'inspector' | 'run')
                }
                className="flex min-h-0 flex-1 flex-col"
              >
                <div className="flex items-center gap-2 border-b px-3 py-1.5">
                  <DrawerTitle className="sr-only">属性与运行</DrawerTitle>
                  <TabsList>
                    <TabsTrigger value="inspector">属性</TabsTrigger>
                    <TabsTrigger value="run">运行</TabsTrigger>
                  </TabsList>
                  <DrawerClose
                    className="ml-auto"
                    aria-label="关闭属性与运行面板"
                  />
                </div>

                <TabsContent
                  value="inspector"
                  keepMounted
                  className="mt-0 min-h-0 flex-1 overflow-y-auto"
                >
                  <InspectorContent locked={editorLocked} />
                </TabsContent>

                <TabsContent
                  value="run"
                  keepMounted
                  className="mt-0 min-h-0 flex-1 overflow-y-auto"
                >
                  {runOpen ? (
                    <RunPanel
                      open={runOpen}
                      runRequest={runRequest}
                      attachRunId={attachRunId}
                      onClose={closeRun}
                      variant="embedded"
                    />
                  ) : (
                    <div className="flex flex-1 flex-col items-center justify-center gap-2 p-4">
                      <p className="text-xs text-muted-foreground">尚未运行</p>
                      <button
                        type="button"
                        className="rounded bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
                        disabled={versionMode}
                        onClick={startRun}
                      >
                        {versionMode ? '版本预览中不可运行' : '运行流程'}
                      </button>
                    </div>
                  )}
                </TabsContent>
              </Tabs>
            </DrawerContent>
          </Drawer>
        </>
      )}
    </div>
  );
}
