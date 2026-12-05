import { hierarchy, tree } from 'd3-hierarchy';
import type {
  FlowDocument,
  FlowEdge,
  FlowNode,
  FlowNodeType,
} from '@/common/model';

interface Size {
  width: number;
  height: number;
}

interface LayoutItem {
  id: string;
  node: FlowNode | null;
  width: number;
  height: number;
  children: LayoutItem[];
}

const HEADER_HEIGHT = 56;
const LEVEL_PADDING = 24;
const MIN_SUBFLOW_WIDTH = 320;
const MIN_SUBFLOW_HEIGHT = 240;

const DEFAULT_SIZES: Record<FlowNodeType, Size> = {
  start: { width: 140, height: 64 },
  end: { width: 140, height: 64 },
  task: { width: 190, height: 72 },
  subflow: { width: MIN_SUBFLOW_WIDTH, height: MIN_SUBFLOW_HEIGHT },
  'logic-and': { width: 150, height: 96 },
  'logic-or': { width: 150, height: 96 },
  'logic-xor': { width: 150, height: 96 },
  'logic-not': { width: 150, height: 96 },
};

function sizeOf(node: FlowNode): Size {
  const fallback = DEFAULT_SIZES[node.type] ?? { width: 190, height: 72 };
  return {
    width: node.width ?? node.measured?.width ?? fallback.width,
    height: node.height ?? node.measured?.height ?? fallback.height,
  };
}

function isLevelEdge(edge: FlowEdge, ids: Set<string>): boolean {
  return ids.has(edge.source) && ids.has(edge.target) && edge.source !== edge.target;
}

interface RankResult {
  rank: Map<string, number>;
}

function computeRanks(nodes: FlowNode[], edges: FlowEdge[]): RankResult {
  const ids = new Set(nodes.map((node) => node.id));
  const indegree = new Map<string, number>();
  const adjacency = new Map<string, string[]>();
  const rank = new Map<string, number>();

  for (const node of nodes) {
    indegree.set(node.id, 0);
    adjacency.set(node.id, []);
    rank.set(node.id, 0);
  }

  for (const edge of edges) {
    if (!isLevelEdge(edge, ids)) continue;
    indegree.set(edge.target, (indegree.get(edge.target) ?? 0) + 1);
    adjacency.get(edge.source)?.push(edge.target);
  }

  const queue = nodes
    .filter((node) => (indegree.get(node.id) ?? 0) === 0)
    .map((node) => node.id)
    .sort();

  while (queue.length > 0) {
    const id = queue.shift()!;
    for (const target of adjacency.get(id) ?? []) {
      rank.set(target, Math.max(rank.get(target) ?? 0, (rank.get(id) ?? 0) + 1));
      const next = (indegree.get(target) ?? 0) - 1;
      indegree.set(target, next);
      if (next === 0) queue.push(target);
    }
  }

  return { rank };
}

function sortEdges(a: FlowEdge, b: FlowEdge, rank: Map<string, number>): number {
  return (
    (rank.get(a.source) ?? 0) - (rank.get(b.source) ?? 0) ||
    (a.data?.priority ?? 0) - (b.data?.priority ?? 0) ||
    a.id.localeCompare(b.id)
  );
}

/**
 * Lays out children of one parent. Positions are written relative to that
 * parent; subflow children are laid out recursively first so their measured
 * bounding box can be used as the parent's node size.
 */
function layoutLevel(
  doc: FlowDocument,
  parentId: string | undefined,
  origin: { x: number; y: number },
  positions: Map<string, { x: number; y: number }>,
  sizes: Map<string, Size>,
): Size {
  const nodes = doc.nodes.filter(
    (node) => (node.parentId ?? undefined) === parentId,
  );
  if (nodes.length === 0) {
    return { width: 0, height: 0 };
  }

  for (const node of nodes) {
    if (node.type !== 'subflow') continue;
    const childSize = layoutLevel(
      doc,
      node.id,
      { x: LEVEL_PADDING, y: HEADER_HEIGHT + LEVEL_PADDING / 2 },
      positions,
      sizes,
    );
    sizes.set(node.id, {
      width: Math.max(node.width ?? 0, MIN_SUBFLOW_WIDTH, childSize.width),
      height: Math.max(node.height ?? 0, MIN_SUBFLOW_HEIGHT, childSize.height),
    });
  }

  const ids = new Set(nodes.map((node) => node.id));
  const edges = doc.edges.filter((edge) => isLevelEdge(edge, ids));
  const { rank } = computeRanks(nodes, edges);

  const parentByTarget = new Map<string, FlowEdge>();
  edges
    .filter(
      (edge) =>
        (rank.get(edge.source) ?? 0) < (rank.get(edge.target) ?? 0),
    )
    .sort((a, b) => sortEdges(a, b, rank))
    .forEach((edge) => {
      if (!parentByTarget.has(edge.target)) {
        parentByTarget.set(edge.target, edge);
      }
    });

  const childrenByParent = new Map<string, FlowNode[]>();
  const roots: FlowNode[] = [];
  for (const node of nodes) {
    const edge = parentByTarget.get(node.id);
    if (!edge) {
      roots.push(node);
      continue;
    }
    const list = childrenByParent.get(edge.source) ?? [];
    list.push(node);
    childrenByParent.set(edge.source, list);
  }

  const orderedChildren = (id: string): FlowNode[] =>
    [...(childrenByParent.get(id) ?? [])].sort(
      (a, b) =>
        (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0) ||
        a.id.localeCompare(b.id),
    );

  const buildItem = (node: FlowNode): LayoutItem => {
    const size = sizes.get(node.id) ?? sizeOf(node);
    return {
      id: node.id,
      node,
      width: size.width,
      height: size.height,
      children: orderedChildren(node.id).map(buildItem),
    };
  };

  const rootItem: LayoutItem = {
    id: '__root',
    node: null,
    width: 0,
    height: 0,
    children: [...roots]
      .sort(
        (a, b) =>
          (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0) ||
          a.id.localeCompare(b.id),
      )
      .map(buildItem),
  };

  const direction = doc.settings.direction;
  const nodeGap = doc.settings.layout.nodeGap;
  const rankGap = doc.settings.layout.rankGap;

  // The sibling axis is horizontal for TB and vertical for LR. Use each
  // node's own size for separation instead of a uniform slot based on the
  // largest node in the level, otherwise one large subflow inflates spacing
  // for every sibling.
  const siblingSize = (item: LayoutItem): number =>
    direction === 'LR' ? item.height : item.width;
  const crossSize = (item: LayoutItem): number =>
    direction === 'LR' ? item.width : item.height;

  const rootHierarchy = hierarchy<LayoutItem>(rootItem, (item) => item.children);
  const treeLayout = tree<LayoutItem>()
    .nodeSize([1, 1])
    .separation((a, b) => {
      const gap = a.parent === b.parent ? nodeGap : nodeGap * 1.15;
      return siblingSize(a.data) / 2 + siblingSize(b.data) / 2 + gap;
    });
  const pointRoot = treeLayout(rootHierarchy);
  const points = pointRoot
    .descendants()
    .filter((point) => point.data.node);

  // Use the DAG rank (longest path from a root) as the layer index instead of
  // the hierarchy depth. A node with several parents may be attached to a
  // shallower primary parent in the d3 tree; the rank keeps it below every
  // predecessor, so merges do not land on the same layer as their sources.
  const rankOf = (item: LayoutItem): number => rank.get(item.id) ?? 0;
  const depthSize = new Map<number, number>();
  for (const point of points) {
    const depthIndex = rankOf(point.data);
    depthSize.set(
      depthIndex,
      Math.max(depthSize.get(depthIndex) ?? 0, crossSize(point.data)),
    );
  }

  const depthOffset = new Map<number, number>();
  let cursor = 0;
  const maxDepth = Math.max(...depthSize.keys());
  for (let depth = 0; depth <= maxDepth; depth += 1) {
    depthOffset.set(depth, cursor);
    cursor += (depthSize.get(depth) ?? 0) + rankGap;
  }

  const raw = points.map((point) => {
    const item = point.data;
    const depthIndex = rankOf(item);
    const crossStart = depthOffset.get(depthIndex) ?? 0;
    const x =
      direction === 'LR' ? crossStart : point.x - item.width / 2;
    const y =
      direction === 'LR' ? point.x - item.height / 2 : crossStart;
    return {
      id: item.id,
      x,
      y,
      width: item.width,
      height: item.height,
    };
  });

  if (raw.length === 0) return { width: 0, height: 0 };

  const minX = Math.min(...raw.map((item) => item.x));
  const minY = Math.min(...raw.map((item) => item.y));
  const maxX = Math.max(...raw.map((item) => item.x + item.width));
  const maxY = Math.max(...raw.map((item) => item.y + item.height));

  for (const item of raw) {
    positions.set(item.id, {
      x: origin.x + item.x - minX,
      y: origin.y + item.y - minY,
    });
  }

  return {
    width: maxX - minX + origin.x + LEVEL_PADDING,
    height: maxY - minY + origin.y + LEVEL_PADDING,
  };
}

/**
 * Lays out every flow level, deepest subflows first, using d3.hierarchy and
 * d3.tree. Cross-level and back edges are ignored for placement.
 */
export function layoutFlow(doc: FlowDocument): FlowDocument {
  if (doc.nodes.length === 0) return doc;

  const positions = new Map<string, { x: number; y: number }>();
  const sizes = new Map<string, Size>();

  layoutLevel(doc, undefined, { x: 0, y: 0 }, positions, sizes);

  const nodes = doc.nodes.map((node) => {
    const position = positions.get(node.id);
    const size = sizes.get(node.id);
    return {
      ...node,
      ...(position ? { position } : {}),
      ...(size
        ? {
            width: Math.max(size.width, node.width ?? 0),
            height: Math.max(size.height, node.height ?? 0),
          }
        : {}),
    };
  });

  return { ...doc, nodes };
}
