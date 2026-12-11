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
  type VariableDef,
} from '@/common/model';
import { createBlankDocument, createDemoDocument } from '@/common/demo';
import { layoutFlow } from '@/common/layout';
import { getFlowRepository } from '@/client/persistence';
import { validateConnection } from '@/common/validation';
import type { PersistenceEvent } from '@/client/stores/persistenceActor';
import { persistenceActor } from '@/client/stores/persistenceActor';

export type SaveStatus = 'idle' | 'pending' | 'saving' | 'saved' | 'error';

export interface RunSnapshotView {
  status: string;
  value: unknown;
  vars: Record<string, unknown>;
  outcome?: string;
  errorNodeId?: string;
  /** Node ids entered so far in this run, used for the visited trail. */
  visited: string[];
  at: number;
}

export interface EditorContext {
  doc: FlowDocument;
  hydrated: boolean;
  dirty: boolean;
  saveStatus: SaveStatus;
  lastSavedAt?: number;
  error?: string;
  /** Set when the document cannot be loaded or was deleted server-side. */
  fatalError?: string;
  past: FlowDocument[];
  future: FlowDocument[];
  historyKey?: string;
  historyAt: number;
  layoutRev: number;
  /** Latest run snapshot, kept outside the document and never persisted. */
  lastRun?: RunSnapshotView;
}

interface Position {
  x: number;
  y: number;
}

const HISTORY_LIMIT = 100;
const HISTORY_COALESCE_MS = 300;
const SUBFLOW_WIDTH = 320;
const SUBFLOW_HEIGHT = 240;
const SUBFLOW_HEADER = 56;
const SUBFLOW_PADDING = 24;

function isPersistentNodeChange(changes: NodeChange<FlowNode>[]): boolean {
  return changes.some((change) => {
    if (change.type === 'select') return false;
    if (change.type === 'dimensions') {
      return change.setAttributes === true || change.setAttributes === 'width' || change.setAttributes === 'height';
    }
    return true;
  });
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
    saveStatus: 'pending',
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

export function applyNodesChange(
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

interface NodeBundle {
  node: FlowNode;
  extraNodes: FlowNode[];
  extraEdges: FlowEdge[];
}

function createNodeBundle(
  nodeType: FlowNodeType,
  position: Position,
): NodeBundle {
  const node = createNode(nodeType, position);
  if (nodeType !== 'subflow') {
    return { node, extraNodes: [], extraEdges: [] };
  }

  node.width = Math.max(node.width ?? 0, SUBFLOW_WIDTH);
  node.height = Math.max(node.height ?? 0, SUBFLOW_HEIGHT);

  const start: FlowNode = {
    ...createNode('start', {
      x: SUBFLOW_PADDING,
      y: SUBFLOW_HEADER,
    }),
    parentId: node.id,
    selected: false,
  };
  const end: FlowNode = {
    ...createNode('end', {
      x: SUBFLOW_PADDING,
      y: SUBFLOW_HEIGHT - 72,
    }),
    parentId: node.id,
    selected: false,
  };

  return {
    node,
    extraNodes: [start, end],
    extraEdges: [createEdge(start.id, end.id, 'out', 'in')],
  };
}

function addNodeToDocument(
  doc: FlowDocument,
  nodeType: FlowNodeType,
  position: Position,
): { doc: FlowDocument; node: FlowNode } {
  const bundle = createNodeBundle(nodeType, position);
  return {
    node: bundle.node,
    doc: {
      ...doc,
      nodes: [
        ...doc.nodes.map((existing) =>
          existing.selected ? { ...existing, selected: false } : existing,
        ),
        bundle.node,
        ...bundle.extraNodes,
      ],
      edges: [...doc.edges, ...bundle.extraEdges],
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

  const bundle = createNodeBundle(nodeType, position);
  const provisional: FlowDocument = {
    ...doc,
    nodes: [
      ...doc.nodes.map((existing) =>
        existing.selected ? { ...existing, selected: false } : existing,
      ),
      bundle.node,
      ...bundle.extraNodes,
    ],
    edges: [...doc.edges, ...bundle.extraEdges],
  };

  const validation = validateConnection(provisional, {
    source: sourceId,
    target: bundle.node.id,
    sourceHandle,
    targetHandle: 'in',
  });
  if (!validation.ok) return null;

  const edge = createEdge(sourceId, bundle.node.id, sourceHandle, 'in');
  return {
    node: bundle.node,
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

function expandIdsWithDescendants(
  doc: FlowDocument,
  ids: Iterable<string>,
): Set<string> {
  const expanded = new Set(ids);
  let changed = true;

  while (changed) {
    changed = false;
    for (const node of doc.nodes) {
      if (
        node.parentId &&
        expanded.has(node.parentId) &&
        !expanded.has(node.id)
      ) {
        expanded.add(node.id);
        changed = true;
      }
    }
  }

  return expanded;
}

function removeNodesFromDocument(
  doc: FlowDocument,
  ids: Iterable<string>,
): FlowDocument {
  const removed = expandIdsWithDescendants(doc, ids);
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
  const selectedNodeIds = doc.nodes
    .filter((node) => node.selected)
    .map((node) => node.id);
  const nodeIds = expandIdsWithDescendants(doc, selectedNodeIds);
  return {
    ...doc,
    nodes: doc.nodes.filter((node) => !nodeIds.has(node.id)),
    edges: doc.edges.filter(
      (edge) =>
        !edge.selected &&
        !nodeIds.has(edge.source) &&
        !nodeIds.has(edge.target),
    ),
  };
}

function estimatedSize(node: FlowNode): { width: number; height: number } {
  if (node.width != null && node.height != null) {
    return { width: node.width, height: node.height };
  }
  if (node.measured?.width != null && node.measured.height != null) {
    return { width: node.measured.width, height: node.measured.height };
  }
  switch (node.type) {
    case 'start':
    case 'end':
      return { width: 140, height: 64 };
    case 'task':
      return { width: 190, height: 72 };
    case 'subflow':
      return { width: SUBFLOW_WIDTH, height: SUBFLOW_HEIGHT };
    default:
      return { width: 150, height: 96 };
  }
}

function absolutePosition(doc: FlowDocument, node: FlowNode): Position {
  let x = node.position.x;
  let y = node.position.y;
  let parentId = node.parentId;
  const seen = new Set<string>();

  while (parentId && !seen.has(parentId)) {
    seen.add(parentId);
    const parent = doc.nodes.find((item) => item.id === parentId);
    if (!parent) break;
    x += parent.position.x;
    y += parent.position.y;
    parentId = parent.parentId;
  }

  return { x, y };
}

function isDescendant(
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

function ensureParentSize(
  nodes: FlowNode[],
  parentId: string,
): FlowNode[] {
  const parent = nodes.find((node) => node.id === parentId);
  if (!parent) return nodes;

  const children = nodes.filter((node) => node.parentId === parentId);
  if (children.length === 0) return nodes;

  let maxRight = 0;
  let maxBottom = 0;
  for (const child of children) {
    const size = estimatedSize(child);
    maxRight = Math.max(maxRight, child.position.x + size.width);
    maxBottom = Math.max(maxBottom, child.position.y + size.height);
  }

  const width = Math.max(
    parent.width ?? 0,
    SUBFLOW_WIDTH,
    maxRight + SUBFLOW_PADDING,
  );
  const height = Math.max(
    parent.height ?? 0,
    SUBFLOW_HEIGHT,
    maxBottom + SUBFLOW_PADDING,
  );

  return nodes.map((node) =>
    node.id === parentId ? { ...node, width, height } : node,
  );
}

function reparentNode(
  doc: FlowDocument,
  nodeId: string,
  targetParentId: string | null,
  position?: Position,
): FlowDocument | null {
  const original = doc.nodes.find((item) => item.id === nodeId);
  if (!original) return null;

  const baseDoc = position
    ? {
        ...doc,
        nodes: doc.nodes.map((item) =>
          item.id === nodeId ? { ...item, position } : item,
        ),
      }
    : doc;
  const node = baseDoc.nodes.find((item) => item.id === nodeId);
  if (!node) return null;

  if (targetParentId) {
    const target = baseDoc.nodes.find((item) => item.id === targetParentId);
    if (
      !target ||
      target.type !== 'subflow' ||
      target.id === node.id ||
      isDescendant(baseDoc, target.id, node.id) ||
      node.parentId === target.id
    ) {
      return null;
    }

    const absolute = absolutePosition(baseDoc, node);
    const parentAbsolute = absolutePosition(baseDoc, target);
    let nodes = baseDoc.nodes.map((item) =>
      item.id === node.id
        ? {
            ...item,
            parentId: target.id,
            position: {
              x: absolute.x - parentAbsolute.x,
              y: absolute.y - parentAbsolute.y,
            },
            extent: undefined,
            expandParent: undefined,
          }
        : item,
    );
    nodes = ensureParentSize(nodes, target.id);
    return { ...doc, nodes };
  }

  if (!node.parentId) return null;

  const parent = baseDoc.nodes.find((item) => item.id === node.parentId);
  const nextParentId = parent?.parentId;
  const nextParent = nextParentId
    ? baseDoc.nodes.find((item) => item.id === nextParentId)
    : undefined;
  const absolute = absolutePosition(baseDoc, node);
  const parentAbsolute = nextParent
    ? absolutePosition(baseDoc, nextParent)
    : { x: 0, y: 0 };

  return {
    ...baseDoc,
    nodes: baseDoc.nodes.map((item) =>
      item.id === node.id
        ? {
            ...item,
            parentId: nextParentId,
            position: {
              x: absolute.x - parentAbsolute.x,
              y: absolute.y - parentAbsolute.y,
            },
            extent: undefined,
            expandParent: undefined,
          }
        : item,
    ),
  };
}

function ungroupSubflow(
  doc: FlowDocument,
  subflowId: string,
): FlowDocument | null {
  const subflow = doc.nodes.find((item) => item.id === subflowId);
  if (!subflow || subflow.type !== 'subflow') return null;

  const parentAbsolute = subflow.parentId
    ? absolutePosition(
        doc,
        doc.nodes.find((item) => item.id === subflow.parentId) ?? subflow,
      )
    : { x: 0, y: 0 };
  const subflowAbsolute = absolutePosition(doc, subflow);
  const children = doc.nodes.filter((node) => node.parentId === subflow.id);
  const internalIds = new Set(
    children
      .filter((node) => node.type === 'start' || node.type === 'end')
      .map((node) => node.id),
  );
  const removedIds = new Set([subflow.id, ...internalIds]);

  return {
    ...doc,
    nodes: doc.nodes
      .filter((node) => !removedIds.has(node.id))
      .map((node) => {
        if (node.parentId !== subflow.id) return node;
        const absolute = {
          x: subflowAbsolute.x + node.position.x,
          y: subflowAbsolute.y + node.position.y,
        };
        return {
          ...node,
          parentId: subflow.parentId,
          position: {
            x: absolute.x - parentAbsolute.x,
            y: absolute.y - parentAbsolute.y,
          },
          extent: undefined,
          expandParent: undefined,
        };
      }),
    edges: doc.edges.filter(
      (edge) =>
        !removedIds.has(edge.source) && !removedIds.has(edge.target),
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
  const fresh = createDemoDocument({
    id: doc.id,
    version: doc.version,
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
      META_UPDATE: types<{ description?: string; tags?: string[] }>(),
      VARIABLES_SET: types<{ variables: VariableDef[] }>(),
      FLOW_RESET: types<{}>(),
      FLOW_NEW: types<{}>(),
      FLOW_LAYOUT: types<{}>(),
      NODE_REPARENT: types<{
        nodeId: string;
        targetParentId: string | null;
        position?: Position;
      }>(),
      UNGROUP_SUBFLOW: types<{ id: string }>(),
      UNDO: types<{}>(),
      REDO: types<{}>(),
      FLUSH_SAVE: types<{ urgent?: boolean }>(),
      DOC_REPLACE: types<{ doc: FlowDocument }>(),
      RUN_SNAPSHOT: types<{
        status: string;
        value: unknown;
        vars: Record<string, unknown>;
        outcome?: string;
        errorNodeId?: string;
        visited?: string[];
      }>(),
      RUN_CLEAR: types<{}>(),
      SAVE_SUCCESS: types<{
        version: number;
        updatedAt: number;
        pending?: boolean;
      }>(),
      SAVE_START: types<{}>(),
      SAVE_ERROR: types<{ message: string; code?: 'not_found' }>(),
    },
  },
  actors: {
    persistence: persistenceActor,
  },
}).createMachine({
  id: 'editor',
  initial: 'booting',
  context: {
    doc: createDemoDocument({ now: 0 }),
    hydrated: false,
    dirty: false,
    saveStatus: 'idle',
    past: [],
    future: [],
    historyAt: 0,
    layoutRev: 0,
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
            fatalError: undefined,
            past: [],
            future: [],
            historyKey: undefined,
            historyAt: 0,
            layoutRev: 0,
            lastRun: undefined,
          },
        }),
        HYDRATE_ERROR: ({ event }) => ({
          target: 'ready',
          context: {
            hydrated: true,
            saveStatus: 'error',
            error: event.message,
            fatalError: event.message,
            past: [],
            future: [],
            historyAt: 0,
            layoutRev: 0,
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

        META_UPDATE: ({ context, event }, enq) => {
          const meta = { ...context.doc.meta };
          if (event.description !== undefined) {
            meta.description = event.description || undefined;
          }
          if (event.tags !== undefined) {
            meta.tags = Array.from(
              new Set(
                event.tags.map((tag) => tag.trim()).filter((tag) => tag.length > 0),
              ),
            );
          }
          const doc = { ...context.doc, meta };
          schedulePersistenceSave(enq, doc);
          return {
            context: commitPatch(context, doc, 'meta'),
          };
        },

        VARIABLES_SET: ({ context, event }, enq) => {
          const doc = {
            ...context.doc,
            variables: event.variables.filter((variable) =>
              variable.key.trim(),
            ),
          };
          schedulePersistenceSave(enq, doc);
          return {
            context: commitPatch(context, doc, 'variables'),
          };
        },

        FLOW_RESET: ({ context }, enq) => {
          const doc = resetDocument(context.doc);
          schedulePersistenceSave(enq, doc);
          return {
            context: {
              ...commitPatch(context, doc, `reset:${Date.now()}`),
              lastRun: undefined,
              layoutRev: context.layoutRev + 1,
            },
          };
        },

        FLOW_NEW: ({ context }, enq) => {
          const fresh = createBlankDocument({
            id: context.doc.id,
            version: context.doc.version,
            now: Date.now(),
          });
          const doc = {
            ...fresh,
            meta: { ...fresh.meta, createdAt: context.doc.meta.createdAt },
          };
          schedulePersistenceSave(enq, doc);
          return {
            context: {
              ...commitPatch(context, doc, `new:${Date.now()}`),
              lastRun: undefined,
              layoutRev: context.layoutRev + 1,
            },
          };
        },

        FLOW_LAYOUT: ({ context }, enq) => {
          const doc = layoutFlow(context.doc);
          schedulePersistenceSave(enq, doc);
          return {
            context: {
              ...commitPatch(context, doc, `layout:${Date.now()}`),
              layoutRev: context.layoutRev + 1,
            },
          };
        },

        NODE_REPARENT: ({ context, event }, enq) => {
          const doc = reparentNode(
            context.doc,
            event.nodeId,
            event.targetParentId,
            event.position,
          );
          if (!doc) return;
          schedulePersistenceSave(enq, doc);
          return {
            context: commitPatch(
              context,
              doc,
              `reparent:${event.nodeId}:${event.targetParentId ?? 'root'}`,
            ),
          };
        },

        UNGROUP_SUBFLOW: ({ context, event }, enq) => {
          const doc = ungroupSubflow(context.doc, event.id);
          if (!doc) return;
          schedulePersistenceSave(enq, doc);
          return {
            context: commitPatch(
              context,
              doc,
              `ungroup:${event.id}`,
            ),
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
              saveStatus: 'pending',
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
              saveStatus: 'pending',
              error: undefined,
            },
          };
        },

        FLUSH_SAVE: ({ event }, enq) => {
          enq.sendTo('persistence', {
            type: 'persist.flush',
            urgent: event.urgent,
          });
        },

        DOC_REPLACE: ({ context, event }, enq) => {
          enq.sendTo('persistence', { type: 'persist.cancel' });
          return {
            context: {
              doc: event.doc,
              dirty: false,
              saveStatus: 'saved',
              lastSavedAt: event.doc.meta.updatedAt,
              past: [],
              future: [],
              historyKey: undefined,
              historyAt: 0,
              layoutRev: context.layoutRev + 1,
              lastRun: undefined,
              error: undefined,
            },
          };
        },

        RUN_SNAPSHOT: ({ event }) => ({
          context: {
            lastRun: {
              status: event.status,
              value: event.value,
              vars: event.vars,
              outcome: event.outcome,
              errorNodeId: event.errorNodeId,
              visited: event.visited ?? [],
              at: Date.now(),
            },
          },
        }),

        RUN_CLEAR: () => ({
          context: { lastRun: undefined },
        }),

        SAVE_START: () => ({
          context: { saveStatus: 'saving' },
        }),

        SAVE_SUCCESS: ({ context, event }) => ({
          context: {
            doc: {
              ...context.doc,
              version: event.version,
              meta: { ...context.doc.meta, updatedAt: event.updatedAt },
            },
            dirty: Boolean(event.pending),
            saveStatus: event.pending ? 'pending' : 'saved',
            lastSavedAt: event.updatedAt,
            error: undefined,
          },
        }),

        SAVE_ERROR: ({ context, event }) => ({
          context: {
            dirty: true,
            saveStatus: 'error',
            error: event.message,
            fatalError:
              event.code === 'not_found' ? event.message : context.fatalError,
          },
        }),
      },
    },
  },
});

const initialDocuments = new Map<string, Promise<FlowDocument>>();

export function loadInitialDocument(
  flowId = DEMO_FLOW_ID,
): Promise<FlowDocument> {
  const repository = getFlowRepository();
  const key = `${repository.mode}:${flowId}`;
  const cached = initialDocuments.get(key);
  if (cached) return cached;

  const promise = (async () => {
    const existing = await repository.get(flowId);
    if (existing) return existing;
    if (repository.mode === 'demo') {
      return repository.create(createDemoDocument());
    }
    throw new Error('流程不存在或无权访问');
  })().catch((error: unknown) => {
    initialDocuments.delete(key);
    throw error;
  });

  initialDocuments.set(key, promise);
  return promise;
}

export const EditorActorContext = createActorContext(editorMachine);

export const EditorProvider = EditorActorContext.Provider;
export const useEditorActorRef = EditorActorContext.useActorRef;
export const useEditorSelector = EditorActorContext.useSelector;
