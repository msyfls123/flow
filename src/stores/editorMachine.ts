import {
  addEdge,
  EdgeChangeset,
  NodeChangeset,
  type Connection,
  type EdgeChange,
  type NodeChange,
} from '@xyflow/react';
import { createActorContext } from '@xstate/react';
import { setup, types } from 'xstate';
import {
  createDefaultDocument,
  createEdgeId,
  createNode,
  DEMO_FLOW_ID,
  sanitizeDocumentForStorage,
  type EdgeData,
  type FlowDocument,
  type FlowEdge,
  type FlowNode,
  type FlowNodeData,
  type FlowNodeType,
} from '@/core/model';
import { demoFlowRepository } from '@/core/persistence';
import { validateConnection } from '@/core/validation';
import type { PersistenceEvent } from '@/stores/persistenceActor';
import { persistenceActor } from '@/stores/persistenceActor';

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error';

export interface EditorContext {
  doc: FlowDocument;
  hydrated: boolean;
  dirty: boolean;
  saveStatus: SaveStatus;
  lastSavedAt?: number;
  error?: string;
  past: FlowDocument[];
  future: FlowDocument[];
  historyKey?: string;
  historyAt: number;
}

interface Position {
  x: number;
  y: number;
}

const HISTORY_LIMIT = 100;
const HISTORY_COALESCE_MS = 300;

function isPersistentNodeChange(changes: NodeChange<FlowNode>[]): boolean {
  return changes.some(
    (change) => change.type !== 'select' && change.type !== 'dimensions',
  );
}

function isPersistentEdgeChange(changes: EdgeChange<FlowEdge>[]): boolean {
  return changes.some((change) => change.type !== 'select');
}

function changesKey(
  prefix: string,
  changes: Array<{ type: string; id: string }>,
): string {
  const signature = changes
    .map((change) => `${change.type}:${change.id}`)
    .sort()
    .join(',');
  return `${prefix}:${signature}`;
}

function commitPatch(
  context: EditorContext,
  doc: FlowDocument,
  historyKey: string,
): Partial<EditorContext> {
  const now = Date.now();
  const shouldRecord =
    context.historyKey !== historyKey ||
    now - context.historyAt > HISTORY_COALESCE_MS;

  return {
    doc,
    past: shouldRecord
      ? [...context.past, context.doc].slice(-HISTORY_LIMIT)
      : context.past,
    future: [],
    historyKey,
    historyAt: now,
    dirty: true,
    saveStatus: 'saving',
    error: undefined,
  };
}

function withCurrentVersion(
  snapshot: FlowDocument,
  current: FlowDocument,
): FlowDocument {
  return {
    ...snapshot,
    version: current.version,
    meta: {
      ...snapshot.meta,
      updatedAt: current.meta.updatedAt,
    },
  };
}

function applyNodesChange(
  doc: FlowDocument,
  changes: NodeChange<FlowNode>[],
): FlowDocument {
  const removedIds = new Set(
    changes
      .filter((change) => change.type === 'remove')
      .map((change) => change.id),
  );
  const nodes = new NodeChangeset<FlowNode>(changes).applyTo(doc.nodes);
  const edges =
    removedIds.size > 0
      ? doc.edges.filter(
          (edge) =>
            !removedIds.has(edge.source) && !removedIds.has(edge.target),
        )
      : doc.edges;

  return { ...doc, nodes, edges };
}

function applyEdgesChange(
  doc: FlowDocument,
  changes: EdgeChange<FlowEdge>[],
): FlowDocument {
  return {
    ...doc,
    edges: new EdgeChangeset<FlowEdge>(changes).applyTo(doc.edges),
  };
}

function createEdge(
  source: string,
  target: string,
  sourceHandle: string,
  targetHandle = 'in',
): FlowEdge {
  return {
    id: createEdgeId(),
    source,
    target,
    sourceHandle,
    targetHandle,
    type: 'custom',
  };
}

function addNodeToDocument(
  doc: FlowDocument,
  nodeType: FlowNodeType,
  position: Position,
): { doc: FlowDocument; node: FlowNode } {
  const node = createNode(nodeType, position);
  return {
    node,
    doc: {
      ...doc,
      nodes: [
        ...doc.nodes.map((existing) =>
          existing.selected ? { ...existing, selected: false } : existing,
        ),
        node,
      ],
    },
  };
}

function addConnectedNode(
  doc: FlowDocument,
  sourceId: string,
  sourceHandle: string,
  nodeType: FlowNodeType,
  position: Position,
): { doc: FlowDocument; node: FlowNode; edge: FlowEdge } | null {
  const source = doc.nodes.find((node) => node.id === sourceId);
  if (!source) return null;

  const node = createNode(nodeType, position);
  const provisional: FlowDocument = {
    ...doc,
    nodes: [
      ...doc.nodes.map((existing) =>
        existing.selected ? { ...existing, selected: false } : existing,
      ),
      node,
    ],
  };

  const validation = validateConnection(provisional, {
    source: sourceId,
    target: node.id,
    sourceHandle,
    targetHandle: 'in',
  });
  if (!validation.ok) return null;

  const edge = createEdge(sourceId, node.id, sourceHandle, 'in');
  return {
    node,
    edge,
    doc: { ...provisional, edges: addEdge(edge, provisional.edges) },
  };
}

function nextNodePosition(doc: FlowDocument, sourceId: string): Position {
  const source = doc.nodes.find((node) => node.id === sourceId);
  if (!source) return { x: 0, y: 0 };

  const outgoing = doc.edges.filter((edge) => edge.source === sourceId).length;
  return doc.settings.direction === 'LR'
    ? { x: source.position.x + 260, y: source.position.y + outgoing * 60 }
    : { x: source.position.x + outgoing * 40, y: source.position.y + 160 };
}

function updateNodeInDocument(
  doc: FlowDocument,
  id: string,
  data: Partial<FlowNodeData>,
): FlowDocument {
  return {
    ...doc,
    nodes: doc.nodes.map((node) =>
      node.id === id ? { ...node, data: { ...node.data, ...data } } : node,
    ),
  };
}

function updateEdgeInDocument(
  doc: FlowDocument,
  id: string,
  data: Partial<EdgeData>,
): FlowDocument {
  return {
    ...doc,
    edges: doc.edges.map((edge) =>
      edge.id === id
        ? { ...edge, data: { ...(edge.data ?? {}), ...data } }
        : edge,
    ),
  };
}

function removeNodesFromDocument(
  doc: FlowDocument,
  ids: Iterable<string>,
): FlowDocument {
  const removed = new Set(ids);
  return {
    ...doc,
    nodes: doc.nodes.filter((node) => !removed.has(node.id)),
    edges: doc.edges.filter(
      (edge) => !removed.has(edge.source) && !removed.has(edge.target),
    ),
  };
}

function removeEdgeFromDocument(doc: FlowDocument, id: string): FlowDocument {
  return {
    ...doc,
    edges: doc.edges.filter((edge) => edge.id !== id),
  };
}

function removeSelectionFromDocument(doc: FlowDocument): FlowDocument {
  const nodeIds = new Set(
    doc.nodes.filter((node) => node.selected).map((node) => node.id),
  );
  return {
    ...doc,
    nodes: doc.nodes.filter((node) => !node.selected),
    edges: doc.edges.filter(
      (edge) =>
        !edge.selected &&
        !nodeIds.has(edge.source) &&
        !nodeIds.has(edge.target),
    ),
  };
}

function addConnection(
  doc: FlowDocument,
  connection: Connection,
): { doc: FlowDocument; edge: FlowEdge } | null {
  const { source, target, sourceHandle, targetHandle } = connection;
  if (!source || !target || !sourceHandle || !targetHandle) return null;

  const edge = createEdge(source, target, sourceHandle, targetHandle);
  return { edge, doc: { ...doc, edges: addEdge(edge, doc.edges) } };
}

function resetDocument(doc: FlowDocument): FlowDocument {
  const fresh = createDefaultDocument({
    id: doc.id,
    version: doc.version,
    title: '未命名流程',
    now: Date.now(),
  });
  return {
    ...fresh,
    meta: {
      ...fresh.meta,
      createdAt: doc.meta.createdAt,
    },
  };
}

interface PersistenceEnqueue {
  sendTo: (target: string, event: PersistenceEvent) => void;
}

function schedulePersistenceSave(
  enq: PersistenceEnqueue,
  doc: FlowDocument,
): void {
  enq.sendTo('persistence', {
    type: 'persist.schedule',
    doc: sanitizeDocumentForStorage(doc),
  });
}

export const editorMachine = setup({
  schemas: {
    context: types<EditorContext>(),
    events: {
      HYDRATE: types<{ doc: FlowDocument }>(),
      HYDRATE_ERROR: types<{ message: string }>(),
      NODES_CHANGE: types<{ changes: NodeChange<FlowNode>[] }>(),
      EDGES_CHANGE: types<{ changes: EdgeChange<FlowEdge>[] }>(),
      CONNECT: types<{ connection: Connection }>(),
      NODE_ADD: types<{ nodeType: FlowNodeType; position: Position }>(),
      NODE_ADD_CONNECTED: types<{
        sourceId: string;
        sourceHandle: string;
        nodeType: FlowNodeType;
        position: Position;
      }>(),
      NODE_ADD_AFTER: types<{
        sourceId: string;
        sourceHandle: string;
        nodeType: FlowNodeType;
      }>(),
      NODE_UPDATE: types<{ id: string; data: Partial<FlowNodeData> }>(),
      NODES_REMOVE: types<{ ids: string[] }>(),
      EDGE_REMOVE: types<{ id: string }>(),
      EDGE_UPDATE: types<{ id: string; data: Partial<EdgeData> }>(),
      REMOVE_SELECTED: types<{}>(),
      TITLE_SET: types<{ title: string }>(),
      FLOW_RESET: types<{}>(),
      UNDO: types<{}>(),
      REDO: types<{}>(),
      FLUSH_SAVE: types<{}>(),
      SAVE_SUCCESS: types<{ version: number; updatedAt: number }>(),
      SAVE_ERROR: types<{ message: string }>(),
    },
  },
  actors: {
    persistence: persistenceActor,
  },
}).createMachine({
  id: 'editor',
  initial: 'booting',
  context: {
    doc: createDefaultDocument({ now: 0 }),
    hydrated: false,
    dirty: false,
    saveStatus: 'idle',
    past: [],
    future: [],
    historyAt: 0,
  },
  invoke: {
    id: 'persistence',
    src: 'persistence',
  },
  states: {
    booting: {
      on: {
        HYDRATE: ({ event }) => ({
          target: 'ready',
          context: {
            doc: event.doc,
            hydrated: true,
            dirty: false,
            saveStatus: 'saved',
            lastSavedAt: event.doc.meta.updatedAt,
            error: undefined,
            past: [],
            future: [],
            historyKey: undefined,
            historyAt: 0,
          },
        }),
        HYDRATE_ERROR: ({ event }) => ({
          target: 'ready',
          context: {
            hydrated: true,
            saveStatus: 'error',
            error: event.message,
            past: [],
            future: [],
            historyAt: 0,
          },
        }),
      },
    },
    ready: {
      on: {
        NODES_CHANGE: ({ context, event }, enq) => {
          const doc = applyNodesChange(context.doc, event.changes);

          if (!isPersistentNodeChange(event.changes)) {
            return { context: { doc } };
          }

          schedulePersistenceSave(enq, doc);
          return {
            context: commitPatch(
              context,
              doc,
              changesKey('nodes', event.changes),
            ),
          };
        },

        EDGES_CHANGE: ({ context, event }, enq) => {
          const doc = applyEdgesChange(context.doc, event.changes);

          if (!isPersistentEdgeChange(event.changes)) {
            return { context: { doc } };
          }

          schedulePersistenceSave(enq, doc);
          return {
            context: commitPatch(
              context,
              doc,
              changesKey('edges', event.changes),
            ),
          };
        },

        CONNECT: ({ context, event }, enq) => {
          if (!validateConnection(context.doc, event.connection).ok) return;

          const next = addConnection(context.doc, event.connection);
          if (!next) return;

          schedulePersistenceSave(enq, next.doc);
          return {
            context: commitPatch(
              context,
              next.doc,
              `connect:${next.edge.id}`,
            ),
          };
        },

        NODE_ADD: ({ context, event }, enq) => {
          const next = addNodeToDocument(
            context.doc,
            event.nodeType,
            event.position,
          );
          schedulePersistenceSave(enq, next.doc);
          return {
            context: commitPatch(
              context,
              next.doc,
              `add:${next.node.id}`,
            ),
          };
        },

        NODE_ADD_CONNECTED: ({ context, event }, enq) => {
          const next = addConnectedNode(
            context.doc,
            event.sourceId,
            event.sourceHandle,
            event.nodeType,
            event.position,
          );
          if (!next) return;

          schedulePersistenceSave(enq, next.doc);
          return {
            context: commitPatch(
              context,
              next.doc,
              `add-connected:${next.node.id}`,
            ),
          };
        },

        NODE_ADD_AFTER: ({ context, event }, enq) => {
          const position = nextNodePosition(context.doc, event.sourceId);
          const next = addConnectedNode(
            context.doc,
            event.sourceId,
            event.sourceHandle,
            event.nodeType,
            position,
          );
          if (!next) return;

          schedulePersistenceSave(enq, next.doc);
          return {
            context: commitPatch(
              context,
              next.doc,
              `add-after:${next.node.id}`,
            ),
          };
        },

        NODE_UPDATE: ({ context, event }, enq) => {
          const doc = updateNodeInDocument(context.doc, event.id, event.data);
          schedulePersistenceSave(enq, doc);
          return {
            context: commitPatch(
              context,
              doc,
              `node:${event.id}:${Object.keys(event.data).sort().join(',')}`,
            ),
          };
        },

        NODES_REMOVE: ({ context, event }, enq) => {
          const ids = new Set(event.ids);
          if (!context.doc.nodes.some((node) => ids.has(node.id))) return;

          const doc = removeNodesFromDocument(context.doc, ids);
          schedulePersistenceSave(enq, doc);
          return {
            context: commitPatch(
              context,
              doc,
              `remove:${[...ids].sort().join(',')}`,
            ),
          };
        },

        EDGE_REMOVE: ({ context, event }, enq) => {
          if (!context.doc.edges.some((edge) => edge.id === event.id)) return;

          const doc = removeEdgeFromDocument(context.doc, event.id);
          schedulePersistenceSave(enq, doc);
          return {
            context: commitPatch(
              context,
              doc,
              `edge-remove:${event.id}`,
            ),
          };
        },

        EDGE_UPDATE: ({ context, event }, enq) => {
          if (!context.doc.edges.some((edge) => edge.id === event.id)) return;

          const doc = updateEdgeInDocument(context.doc, event.id, event.data);
          schedulePersistenceSave(enq, doc);
          return {
            context: commitPatch(
              context,
              doc,
              `edge:${event.id}:${Object.keys(event.data).sort().join(',')}`,
            ),
          };
        },

        REMOVE_SELECTED: ({ context }, enq) => {
          const selectedNodeIds = context.doc.nodes
            .filter((node) => node.selected)
            .map((node) => node.id);
          const selectedEdgeIds = context.doc.edges
            .filter((edge) => edge.selected)
            .map((edge) => edge.id);
          if (selectedNodeIds.length === 0 && selectedEdgeIds.length === 0) {
            return;
          }

          const doc = removeSelectionFromDocument(context.doc);
          schedulePersistenceSave(enq, doc);
          return {
            context: commitPatch(
              context,
              doc,
              `remove-selected:${[...selectedNodeIds, ...selectedEdgeIds]
                .sort()
                .join(',')}`,
            ),
          };
        },

        TITLE_SET: ({ context, event }, enq) => {
          const doc = {
            ...context.doc,
            meta: { ...context.doc.meta, title: event.title },
          };
          schedulePersistenceSave(enq, doc);
          return {
            context: commitPatch(context, doc, 'title'),
          };
        },

        FLOW_RESET: ({ context }, enq) => {
          const doc = resetDocument(context.doc);
          schedulePersistenceSave(enq, doc);
          return {
            context: commitPatch(context, doc, `reset:${Date.now()}`),
          };
        },

        UNDO: ({ context }, enq) => {
          if (context.past.length === 0) return;

          const previous = context.past[context.past.length - 1];
          const doc = withCurrentVersion(previous, context.doc);
          schedulePersistenceSave(enq, doc);
          return {
            context: {
              doc,
              past: context.past.slice(0, -1),
              future: [context.doc, ...context.future].slice(0, HISTORY_LIMIT),
              historyKey: undefined,
              historyAt: 0,
              dirty: true,
              saveStatus: 'saving',
              error: undefined,
            },
          };
        },

        REDO: ({ context }, enq) => {
          if (context.future.length === 0) return;

          const next = context.future[0];
          const doc = withCurrentVersion(next, context.doc);
          schedulePersistenceSave(enq, doc);
          return {
            context: {
              doc,
              past: [...context.past, context.doc].slice(-HISTORY_LIMIT),
              future: context.future.slice(1),
              historyKey: undefined,
              historyAt: 0,
              dirty: true,
              saveStatus: 'saving',
              error: undefined,
            },
          };
        },

        FLUSH_SAVE: (_, enq) => {
          enq.sendTo('persistence', { type: 'persist.flush' });
        },

        SAVE_SUCCESS: ({ context, event }) => ({
          context: {
            doc: {
              ...context.doc,
              version: event.version,
              meta: { ...context.doc.meta, updatedAt: event.updatedAt },
            },
            dirty: false,
            saveStatus: 'saved',
            lastSavedAt: event.updatedAt,
            error: undefined,
          },
        }),

        SAVE_ERROR: ({ event }) => ({
          context: {
            dirty: true,
            saveStatus: 'error',
            error: event.message,
          },
        }),
      },
    },
  },
});

let initialDocumentPromise: Promise<FlowDocument> | undefined;

export function loadInitialDocument(): Promise<FlowDocument> {
  if (!initialDocumentPromise) {
    initialDocumentPromise = (async () => {
      const existing = await demoFlowRepository.get(DEMO_FLOW_ID);
      if (existing) return existing;
      return demoFlowRepository.create(createDefaultDocument());
    })().catch((error: unknown) => {
      initialDocumentPromise = undefined;
      throw error;
    });
  }
  return initialDocumentPromise;
}

export const EditorActorContext = createActorContext(editorMachine);

export const EditorProvider = EditorActorContext.Provider;
export const useEditorActorRef = EditorActorContext.useActorRef;
export const useEditorSelector = EditorActorContext.useSelector;
