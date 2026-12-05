import { describe, expect, it } from 'vitest';
import {
  createDefaultDocument,
  createNode,
  type FlowDocument,
  type FlowEdge,
  type FlowNode,
} from '@/common/model';
import { layoutFlow } from './d3Hierarchy';

function edge(
  id: string,
  source: string,
  target: string,
  sourceHandle = 'out',
  targetHandle = 'in',
): FlowEdge {
  return { id, source, target, sourceHandle, targetHandle, type: 'custom' };
}

function node(doc: FlowDocument, id: string): FlowNode {
  const found = doc.nodes.find((item) => item.id === id);
  if (!found) throw new Error(`node not found: ${id}`);
  return found;
}

function widthOf(item: FlowNode, fallback = 190): number {
  return item.width ?? item.measured?.width ?? fallback;
}

function heightOf(item: FlowNode, fallback = 72): number {
  return item.height ?? item.measured?.height ?? fallback;
}

describe('layoutFlow', () => {
  it('keeps a logic node clear of its child below', () => {
    const base = createDefaultDocument({ now: 0 });
    const andNode = {
      ...createNode('logic-and', { x: 0, y: 0 }),
      measured: { width: 150, height: 120 },
    };
    const below = {
      ...createNode('task', { x: 0, y: 0 }),
      measured: { width: 190, height: 72 },
    };
    const doc: FlowDocument = {
      ...base,
      nodes: [
        node(base, 'start'),
        andNode,
        below,
        node(base, 'end'),
      ],
      edges: [
        edge('e1', 'start', andNode.id),
        edge('e2', andNode.id, below.id, 'out:true'),
        edge('e3', below.id, 'end'),
      ],
    };

    const laidOut = layoutFlow(doc);
    const andResult = node(laidOut, andNode.id);
    const belowResult = node(laidOut, below.id);
    const verticalGap =
      belowResult.position.y -
      (andResult.position.y + heightOf(andResult, 96));

    expect(verticalGap).toBeGreaterThanOrEqual(
      laidOut.settings.layout.rankGap - 1,
    );
  });

  it('reserves a tall default slot for unmeasured logic nodes', () => {
    // `measured` is stripped before persisting, so a freshly loaded document
    // relies on the default height until React Flow reports real dimensions.
    const base = createDefaultDocument({ now: 0 });
    const andNode = createNode('logic-and', { x: 0, y: 0 });
    const below = createNode('task', { x: 0, y: 0 });
    const doc: FlowDocument = {
      ...base,
      nodes: [
        node(base, 'start'),
        andNode,
        below,
        node(base, 'end'),
      ],
      edges: [
        edge('e1', 'start', andNode.id),
        edge('e2', andNode.id, below.id, 'out:true'),
        edge('e3', below.id, 'end'),
      ],
    };

    const laidOut = layoutFlow(doc);
    const andResult = node(laidOut, andNode.id);
    const belowResult = node(laidOut, below.id);
    const verticalGap = belowResult.position.y - andResult.position.y;

    // A logic node renders roughly 100px tall (two-line body + true/false
    // footer); the default layout slot must not fall back to the old 56px.
    expect(verticalGap).toBeGreaterThanOrEqual(
      96 + laidOut.settings.layout.rankGap - 1,
    );
  });

  it('does not inflate sibling spacing because of a large subflow', () => {
    const base = createDefaultDocument({ now: 0 });
    const subflow = {
      ...createNode('subflow', { x: 0, y: 0 }),
      width: 320,
      height: 240,
    };
    const firstTask = {
      ...createNode('task', { x: 0, y: 0 }),
      measured: { width: 190, height: 72 },
    };
    const secondTask = {
      ...createNode('task', { x: 0, y: 0 }),
      measured: { width: 190, height: 72 },
    };
    const doc: FlowDocument = {
      ...base,
      nodes: [
        node(base, 'start'),
        subflow,
        firstTask,
        secondTask,
        node(base, 'end'),
      ],
      edges: [
        edge('e1', 'start', subflow.id),
        edge('e2', 'start', firstTask.id),
        edge('e3', 'start', secondTask.id),
        edge('e4', firstTask.id, 'end'),
      ],
    };

    const laidOut = layoutFlow(doc);
    const siblings = [subflow, firstTask, secondTask]
      .map((item) => node(laidOut, item.id))
      .sort((a, b) => a.position.x - b.position.x);

    for (let index = 1; index < siblings.length; index += 1) {
      const previous = siblings[index - 1];
      const current = siblings[index];
      const gap =
        current.position.x - (previous.position.x + widthOf(previous));
      expect(gap).toBeGreaterThan(0);
      expect(gap).toBeLessThanOrEqual(laidOut.settings.layout.nodeGap + 1);
    }
  });

  it('places a multi-parent merge below its deepest predecessor', () => {
    const base = createDefaultDocument({ now: 0 });
    const a = createNode('task', { x: 0, y: 0 });
    const b = createNode('task', { x: 0, y: 0 });
    const x = createNode('task', { x: 0, y: 0 });
    const c = createNode('task', { x: 0, y: 0 });
    const doc: FlowDocument = {
      ...base,
      nodes: [node(base, 'start'), a, b, x, c],
      edges: [
        edge('e1', 'start', a.id),
        edge('e2', a.id, b.id),
        edge('e3', b.id, c.id),
        edge('e4', 'start', x.id),
        edge('e5', x.id, c.id),
      ],
    };

    const laidOut = layoutFlow(doc);
    const bResult = node(laidOut, b.id);
    const cResult = node(laidOut, c.id);
    const verticalGap =
      cResult.position.y - (bResult.position.y + heightOf(bResult));

    // c's primary parent is x (rank 1), but its deepest predecessor is b
    // (rank 2), so c must still be laid out one rank below b.
    expect(verticalGap).toBeGreaterThanOrEqual(
      laidOut.settings.layout.rankGap - 1,
    );
  });

  it('lays out nested subflow children inside the parent bounds', () => {
    const base = createDefaultDocument({ now: 0 });
    const subflow = {
      ...createNode('subflow', { x: 0, y: 0 }),
      width: 320,
      height: 240,
    };
    const start = {
      ...createNode('start', { x: 0, y: 0 }),
      parentId: subflow.id,
      measured: { width: 140, height: 64 },
    };
    const end = {
      ...createNode('end', { x: 0, y: 0 }),
      parentId: subflow.id,
      measured: { width: 140, height: 64 },
    };
    const doc: FlowDocument = {
      ...base,
      nodes: [node(base, 'start'), subflow, start, end, node(base, 'end')],
      edges: [edge('e1', start.id, end.id)],
    };

    const laidOut = layoutFlow(doc);
    const parent = node(laidOut, subflow.id);
    const childStart = node(laidOut, start.id);
    const childEnd = node(laidOut, end.id);
    const parentWidth = widthOf(parent, 320);
    const parentHeight = heightOf(parent, 240);

    for (const child of [childStart, childEnd]) {
      expect(child.position.x).toBeGreaterThanOrEqual(0);
      expect(child.position.y).toBeGreaterThanOrEqual(0);
      expect(child.position.x + widthOf(child, 140)).toBeLessThanOrEqual(
        parentWidth,
      );
      expect(child.position.y + heightOf(child, 64)).toBeLessThanOrEqual(
        parentHeight,
      );
    }
  });
});
