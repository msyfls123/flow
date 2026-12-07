import { describe, expect, it } from 'vitest';
import {
  createDefaultDocument,
  createNode,
  type FlowDocument,
  type FlowNode,
  type FlowNodeType,
} from '@/common/model';
import { validateConnection } from './connection';

function makeNode(
  type: FlowNodeType,
  id: string,
  data: Partial<FlowNode['data']> = {},
): FlowNode {
  const node = createNode(type, { x: 0, y: 0 });
  return { ...node, id, data: { ...node.data, ...data } };
}

function buildDoc(nodes: FlowNode[], edges: FlowDocument['edges']): FlowDocument {
  return { ...createDefaultDocument({ now: 0 }), nodes, edges };
}

describe('validateConnection', () => {
  it('allows multiple out edges from start', () => {
    const doc = buildDoc(
      [
        makeNode('start', 'start'),
        makeNode('task', 'a'),
        makeNode('task', 'b'),
      ],
      [
        {
          id: 'e1',
          source: 'start',
          target: 'a',
          sourceHandle: 'out',
          targetHandle: 'in',
          type: 'custom',
        },
      ],
    );

    expect(
      validateConnection(doc, {
        source: 'start',
        target: 'b',
        sourceHandle: 'out',
        targetHandle: 'in',
      }).ok,
    ).toBe(true);
  });

  it('allows multiple inputs on AND/OR join nodes', () => {
    const doc = buildDoc(
      [
        makeNode('start', 'start'),
        makeNode('task', 'a'),
        makeNode('task', 'b'),
        makeNode('logic-and', 'join', { gate: { operands: [] } }),
      ],
      [
        {
          id: 'e1',
          source: 'a',
          target: 'join',
          sourceHandle: 'out',
          targetHandle: 'in',
          type: 'custom',
        },
      ],
    );

    expect(
      validateConnection(doc, {
        source: 'b',
        target: 'join',
        sourceHandle: 'out',
        targetHandle: 'in',
      }).ok,
    ).toBe(true);
  });

  it('keeps NOT as a single-input node', () => {
    const doc = buildDoc(
      [
        makeNode('start', 'start'),
        makeNode('task', 'a'),
        makeNode('task', 'b'),
        makeNode('logic-not', 'not', { gate: { operands: ['true'] } }),
      ],
      [
        {
          id: 'e1',
          source: 'a',
          target: 'not',
          sourceHandle: 'out',
          targetHandle: 'in',
          type: 'custom',
        },
      ],
    );

    const result = validateConnection(doc, {
      source: 'b',
      target: 'not',
      sourceHandle: 'out',
      targetHandle: 'in',
    });
    expect(result.ok).toBe(false);
    expect(result.code).toBe('E_FANIN');
  });

  it('allows XOR branch handles to connect downstream', () => {
    const doc = buildDoc(
      [
        makeNode('logic-xor', 'xor', {
          gate: {
            operands: [],
            branches: [{ key: 'branch1', label: '分支 1' }],
          },
        }),
        makeNode('task', 'task'),
      ],
      [],
    );

    expect(
      validateConnection(doc, {
        source: 'xor',
        target: 'task',
        sourceHandle: 'out:branch:branch1',
        targetHandle: 'in',
      }).ok,
    ).toBe(true);
  });

  it('limits each XOR branch to a single outgoing edge', () => {
    const doc = buildDoc(
      [
        makeNode('logic-xor', 'xor', {
          gate: {
            operands: [],
            branches: [{ key: 'branch1', label: '分支 1' }],
          },
        }),
        makeNode('task', 'a'),
        makeNode('task', 'b'),
      ],
      [
        {
          id: 'e1',
          source: 'xor',
          target: 'a',
          sourceHandle: 'out:branch:branch1',
          targetHandle: 'in',
          type: 'custom',
        },
      ],
    );

    const result = validateConnection(doc, {
      source: 'xor',
      target: 'b',
      sourceHandle: 'out:branch:branch1',
      targetHandle: 'in',
    });
    expect(result.ok).toBe(false);
    expect(result.code).toBe('E_FANOUT');
  });
});
