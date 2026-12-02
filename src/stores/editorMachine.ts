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
  type FlowDocument,
  type FlowEdge,
  type FlowNode,
  type FlowNodeData,
  type FlowNodeType,
} from '@/core/model';
import { demoFlowRepository } from '@/core/persistence';
import { persistenceActor } from '@/stores/persistenceActor';

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error';

export interface EditorContext {
  doc: FlowDocument;
  hydrated: boolean;
  dirty: boolean;
  saveStatus: SaveStatus;
  lastSavedAt?: number;
  error?: string;
}

interface Position {
  x: number;
  y: number;
}

function isPersistentNodeChange(changes: NodeChange<FlowNode>[]): boolean {
  return changes.some(
    (change) => change.type !== 'select' && change.type !== 'dimensions',
  );
}

function isPersistentEdgeChange(changes: EdgeChange<FlowEdge>[]): boolean {
  return changes.some((change) => change.type !== 'select');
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

function addNodeToDocument(
  doc: FlowDocument,
  nodeType: FlowNodeType,
  position: Position,
): FlowDocument {
  const node = createNode(nodeType, position);
  return {
    ...doc,
    nodes: [
      ...doc.nodes.map((existing) =>
        existing.selected ? { ...existing, selected: false } : existing,
      ),
      node,
    ],
  };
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

function canConnect(doc: FlowDocument, connection: Connection): boolean {
  const { source, target, sourceHandle, targetHandle } = connection;
  if (!source || !target || source === target) return false;

  return !doc.edges.some(
    (edge) =>
      edge.source === source &&
      edge.target === target &&
      (edge.sourceHandle ?? null) === sourceHandle &&
      (edge.targetHandle ?? null) === targetHandle,
  );
}

function addConnection(
  doc: FlowDocument,
  connection: Connection,
): FlowDocument {
  const { source, target, sourceHandle, targetHandle } = connection;
  if (!source || !target) return doc;

  const edge: FlowEdge = {
    id: createEdgeId(),
    source,
    target,
    sourceHandle: sourceHandle ?? undefined,
    targetHandle: targetHandle ?? undefined,
    type: 'custom',
  };

  return { ...doc, edges: addEdge(edge, doc.edges) };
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
      NODE_UPDATE: types<{ id: string; data: Partial<FlowNodeData> }>(),
      NODES_REMOVE: types<{ ids: string[] }>(),
      EDGE_REMOVE: types<{ id: string }>(),
      REMOVE_SELECTED: types<{}>(),
      TITLE_SET: types<{ title: string }>(),
      FLOW_RESET: types<{}>(),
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
          },
        }),
        HYDRATE_ERROR: ({ event }) => ({
          target: 'ready',
          context: {
            hydrated: true,
            saveStatus: 'error',
            error: event.message,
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

          enq.sendTo('persistence', {
            type: 'persist.schedule',
            doc: sanitizeDocumentForStorage(doc),
          });
          return {
            context: {
              doc,
              dirty: true,
              saveStatus: 'saving',
              error: undefined,
            },
          };
        },

        EDGES_CHANGE: ({ context, event }, enq) => {
          const doc = applyEdgesChange(context.doc, event.changes);

          if (!isPersistentEdgeChange(event.changes)) {
            return { context: { doc } };
          }

          enq.sendTo('persistence', {
            type: 'persist.schedule',
            doc: sanitizeDocumentForStorage(doc),
          });
          return {
            context: {
              doc,
              dirty: true,
              saveStatus: 'saving',
              error: undefined,
            },
          };
        },

        CONNECT: ({ context, event }, enq) => {
          if (!canConnect(context.doc, event.connection)) return;

          const doc = addConnection(context.doc, event.connection);
          enq.sendTo('persistence', {
            type: 'persist.schedule',
            doc: sanitizeDocumentForStorage(doc),
          });
          return {
            context: {
              doc,
              dirty: true,
              saveStatus: 'saving',
              error: undefined,
            },
          };
        },

        NODE_ADD: ({ context, event }, enq) => {
          const doc = addNodeToDocument(
            context.doc,
            event.nodeType,
            event.position,
          );
          enq.sendTo('persistence', {
            type: 'persist.schedule',
            doc: sanitizeDocumentForStorage(doc),
          });
          return {
            context: {
              doc,
              dirty: true,
              saveStatus: 'saving',
              error: undefined,
            },
          };
        },

        NODE_UPDATE: ({ context, event }, enq) => {
          const doc = updateNodeInDocument(context.doc, event.id, event.data);
          enq.sendTo('persistence', {
            type: 'persist.schedule',
            doc: sanitizeDocumentForStorage(doc),
          });
          return {
            context: {
              doc,
              dirty: true,
              saveStatus: 'saving',
              error: undefined,
            },
          };
        },

        NODES_REMOVE: ({ context, event }, enq) => {
          const ids = new Set(event.ids);
          if (!context.doc.nodes.some((node) => ids.has(node.id))) return;

          const doc = removeNodesFromDocument(context.doc, ids);
          enq.sendTo('persistence', {
            type: 'persist.schedule',
            doc: sanitizeDocumentForStorage(doc),
          });
          return {
            context: {
              doc,
              dirty: true,
              saveStatus: 'saving',
              error: undefined,
            },
          };
        },

        EDGE_REMOVE: ({ context, event }, enq) => {
          if (!context.doc.edges.some((edge) => edge.id === event.id)) return;

          const doc = removeEdgeFromDocument(context.doc, event.id);
          enq.sendTo('persistence', {
            type: 'persist.schedule',
            doc: sanitizeDocumentForStorage(doc),
          });
          return {
            context: {
              doc,
              dirty: true,
              saveStatus: 'saving',
              error: undefined,
            },
          };
        },

        REMOVE_SELECTED: ({ context }, enq) => {
          const hasSelection =
            context.doc.nodes.some((node) => node.selected) ||
            context.doc.edges.some((edge) => edge.selected);
          if (!hasSelection) return;

          const doc = removeSelectionFromDocument(context.doc);
          enq.sendTo('persistence', {
            type: 'persist.schedule',
            doc: sanitizeDocumentForStorage(doc),
          });
          return {
            context: {
              doc,
              dirty: true,
              saveStatus: 'saving',
              error: undefined,
            },
          };
        },

        TITLE_SET: ({ context, event }, enq) => {
          const doc = {
            ...context.doc,
            meta: { ...context.doc.meta, title: event.title },
          };
          enq.sendTo('persistence', {
            type: 'persist.schedule',
            doc: sanitizeDocumentForStorage(doc),
          });
          return {
            context: {
              doc,
              dirty: true,
              saveStatus: 'saving',
              error: undefined,
            },
          };
        },

        FLOW_RESET: ({ context }, enq) => {
          const doc = resetDocument(context.doc);
          enq.sendTo('persistence', {
            type: 'persist.schedule',
            doc: sanitizeDocumentForStorage(doc),
          });
          return {
            context: {
              doc,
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
