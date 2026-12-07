import { createActor, createAsyncLogic } from 'xstate';
import { describe, expect, it } from 'vitest';
import {
  createDefaultDocument,
  createNode,
  type FlowDocument,
  type FlowEdge,
  type FlowNode,
  type FlowNodeType,
} from '@/common/model';
import { validateFlow } from '@/common/validation';
import { compileFlow } from './compileFlow';

function makeNode(
  type: FlowNodeType,
  id: string,
  data: Partial<FlowNode['data']> = {},
  parentId?: string,
): FlowNode {
  const node = createNode(type, { x: 0, y: 0 });
  return {
    ...node,
    id,
    parentId,
    position: { x: 0, y: 0 },
    data: { ...node.data, ...data },
  };
}

function makeEdge(
  id: string,
  source: string,
  target: string,
  sourceHandle = 'out',
): FlowEdge {
  return {
    id,
    source,
    target,
    sourceHandle,
    targetHandle: 'in',
    type: 'custom',
  };
}

function documentWith(
  nodes: FlowNode[],
  edges: FlowEdge[],
): FlowDocument {
  const base = createDefaultDocument({ now: 0 });
  return { ...base, nodes, edges };
}

function run(doc: FlowDocument) {
  const result = compileFlow(doc);
  expect(result.diagnostics.filter((item) => item.severity === 'error')).toEqual(
    [],
  );
  expect(result.machine).not.toBeNull();
  const actor = createActor(result.machine!);
  actor.start();
  return actor.getSnapshot();
}

function waitForTerminal(actor: ReturnType<typeof createActor>) {
  return new Promise<ReturnType<typeof actor.getSnapshot>>((resolve) => {
    const snapshot = actor.getSnapshot();
    if (snapshot.status !== 'active') {
      resolve(snapshot);
      return;
    }
    const subscription = actor.subscribe((next) => {
      if (next.status !== 'active') {
        subscription.unsubscribe();
        resolve(next);
      }
    });
  });
}

function forkJoinDoc(joinType: 'logic-and' | 'logic-or'): FlowDocument {
  return documentWith(
    [
      makeNode('start', 'start'),
      makeNode('task', 'fork', {
        execution: { kind: 'instant', steps: [] },
      }),
      makeNode('task', 'a1', {
        execution: {
          kind: 'invoke',
          invoke: {
            id: 'run',
            type: 'ai.complete',
            config: { prompt: 'a' },
            assignTo: 'a',
            valueFrom: 'output.text',
          },
        },
      }),
      makeNode('task', 'b1', {
        execution: {
          kind: 'invoke',
          invoke: {
            id: 'run',
            type: 'ai.complete',
            config: { prompt: 'b' },
            assignTo: 'b',
            valueFrom: 'output.text',
          },
        },
      }),
      makeNode(joinType, 'join', { gate: { operands: [] } }),
      makeNode('end', 'end', {
        execution: { kind: 'final', outcome: 'success' },
      }),
    ],
    [
      makeEdge('e1', 'start', 'fork'),
      makeEdge('e2', 'fork', 'a1'),
      makeEdge('e3', 'fork', 'b1'),
      makeEdge('e4', 'a1', 'join'),
      makeEdge('e5', 'b1', 'join'),
      makeEdge('e6', 'join', 'end', 'out:true'),
    ],
  );
}

describe('compileFlow', () => {
  it('reports every entered state in order', () => {
    const doc = createDefaultDocument({ now: 0 });
    const entered: string[] = [];
    const result = compileFlow(doc, {
      onStateEnter: (nodeId) => entered.push(nodeId),
    });
    expect(result.machine).not.toBeNull();

    const actor = createActor(result.machine!);
    actor.start();
    expect(entered).toEqual(['start', 'task', 'end']);
  });

  it('compiles the starter document to a finished machine', () => {
    const doc = createDefaultDocument({ now: 0 });
    const result = compileFlow(doc);
    expect(result.definition).not.toBeNull();
    expect(() => JSON.stringify(result.definition)).not.toThrow();

    const snapshot = run(doc);
    expect(snapshot.status).toBe('done');
    expect(snapshot.context.meta.outcome).toBe('success');
  });

  it('routes logic-and by operand result', () => {
    const doc = documentWith(
      [
        makeNode('start', 'start'),
        makeNode('logic-and', 'gate', {
          gate: { operands: ['vars.flag', 'true'] },
        }),
        makeNode('end', 'yes', {
          execution: { kind: 'final', outcome: 'success' },
        }),
        makeNode('end', 'no', {
          execution: { kind: 'final', outcome: 'failure' },
        }),
      ],
      [
        makeEdge('e1', 'start', 'gate'),
        makeEdge('e2', 'gate', 'yes', 'out:true'),
        makeEdge('e3', 'gate', 'no', 'out:false'),
      ],
    );
    doc.variables = [
      { key: 'flag', type: 'boolean', defaultValue: true },
    ];

    const snapshot = run(doc);
    expect(snapshot.status).toBe('done');
    expect(snapshot.value).toBe('yes');
    expect(snapshot.context.meta.outcome).toBe('success');
  });

  it('supports conditional start fan-out', () => {
    const make = (flag: boolean) => {
      const doc = documentWith(
        [
          makeNode('start', 'start'),
          makeNode('end', 'yes', {
            execution: { kind: 'final', outcome: 'success' },
          }),
          makeNode('end', 'no', {
            execution: { kind: 'final', outcome: 'failure' },
          }),
        ],
        [
          {
            ...makeEdge('e1', 'start', 'yes'),
            data: { condition: 'vars.flag', priority: 0 },
          },
          makeEdge('e2', 'start', 'no'),
        ],
      );
      doc.variables = [{ key: 'flag', type: 'boolean', defaultValue: flag }];
      return doc;
    };

    expect(run(make(true)).value).toBe('yes');
    expect(run(make(false)).value).toBe('no');
  });

  it('applies per-run variable overrides over declared defaults', () => {
    const doc = documentWith(
      [
        makeNode('start', 'start'),
        makeNode('logic-and', 'gate', {
          gate: { operands: ['vars.flag', 'true'] },
        }),
        makeNode('end', 'yes', {
          execution: { kind: 'final', outcome: 'success' },
        }),
        makeNode('end', 'no', {
          execution: { kind: 'final', outcome: 'failure' },
        }),
      ],
      [
        makeEdge('e1', 'start', 'gate'),
        makeEdge('e2', 'gate', 'yes', 'out:true'),
        makeEdge('e3', 'gate', 'no', 'out:false'),
      ],
    );
    doc.variables = [
      { key: 'flag', type: 'boolean', defaultValue: false },
    ];

    const result = compileFlow(doc, { initialVars: { flag: true } });
    expect(result.ok).toBe(true);
    const actor = createActor(result.machine!);
    actor.start();
    expect(actor.getSnapshot().value).toBe('yes');
  });

  it('evaluates xor branches in priority order and falls back to else', () => {
    const make = (score: number) => {
      const doc = documentWith(
        [
          makeNode('start', 'start'),
          makeNode('logic-xor', 'check'),
          makeNode('end', 'publish', {
            execution: { kind: 'final', outcome: 'success' },
          }),
          makeNode('end', 'revise', {
            execution: { kind: 'final', outcome: 'success' },
          }),
          makeNode('end', 'fallback', {
            execution: { kind: 'final', outcome: 'failure' },
          }),
        ],
        [
          makeEdge('e1', 'start', 'check'),
          {
            ...makeEdge('e2', 'check', 'publish', 'out:branch:pass'),
            data: { condition: 'vars.score >= 0.8', priority: 0 },
          },
          {
            ...makeEdge('e3', 'check', 'revise', 'out:branch:revise'),
            data: { condition: 'vars.score >= 0.5', priority: 1 },
          },
          makeEdge('e4', 'check', 'fallback', 'out:else'),
        ],
      );
      doc.variables = [{ key: 'score', type: 'number', defaultValue: score }];
      return doc;
    };

    expect(run(make(0.9)).value).toBe('publish');
    expect(run(make(0.6)).value).toBe('revise');
    expect(run(make(0.1)).value).toBe('fallback');
  });

  it('runs every branch of an AND fork/join before continuing', () => {
    const doc = documentWith(
      [
        makeNode('start', 'start'),
        makeNode('task', 'fork', {
          execution: { kind: 'instant', steps: [] },
        }),
        makeNode('task', 'a1', {
          execution: {
            kind: 'instant',
            steps: [
              {
                id: 's1',
                type: 'data.set',
                config: { value: 'A' },
                assignTo: 'a',
              },
            ],
          },
        }),
        makeNode('task', 'b1', {
          execution: {
            kind: 'instant',
            steps: [
              {
                id: 's1',
                type: 'data.set',
                config: { value: 'B' },
                assignTo: 'b',
              },
            ],
          },
        }),
        makeNode('logic-and', 'join', { gate: { operands: [] } }),
        makeNode('end', 'end', {
          execution: { kind: 'final', outcome: 'success' },
        }),
      ],
      [
        makeEdge('e1', 'start', 'fork'),
        makeEdge('e2', 'fork', 'a1'),
        makeEdge('e3', 'fork', 'b1'),
        makeEdge('e4', 'a1', 'join'),
        makeEdge('e5', 'b1', 'join'),
        makeEdge('e6', 'join', 'end', 'out:true'),
      ],
    );

    const snapshot = run(doc);
    expect(snapshot.status).toBe('done');
    expect(snapshot.value).toBe('end');
    expect(snapshot.context.vars.a).toBe('A');
    expect(snapshot.context.vars.b).toBe('B');
  });

  it('compiles fork/join regions into XState parallel states', () => {
    const result = compileFlow(forkJoinDoc('logic-and'));
    expect(result.ok).toBe(true);
    const machine = result.machine as unknown as {
      states: Record<string, { type?: string; states?: Record<string, unknown> }>;
    };
    const parallel = machine.states['__fork_fork'];
    expect(parallel?.type).toBe('parallel');
    expect(machine.states['a1']).toBeUndefined();
    expect(machine.states['b1']).toBeUndefined();
  });

  it('runs AND fork branches concurrently and joins after all complete', async () => {
    const events: string[] = [];
    const actors = {
      'actor:a1:run': createAsyncLogic({
        run: async () => {
          events.push('a:start');
          await new Promise((resolve) => setTimeout(resolve, 40));
          events.push('a:done');
          return { text: 'A' };
        },
      }),
      'actor:b1:run': createAsyncLogic({
        run: async () => {
          events.push('b:start');
          await new Promise((resolve) => setTimeout(resolve, 5));
          events.push('b:done');
          return { text: 'B' };
        },
      }),
    };

    const result = compileFlow(forkJoinDoc('logic-and'), { actors });
    expect(result.ok).toBe(true);
    const actor = createActor(result.machine!);
    actor.start();
    const snapshot = await waitForTerminal(actor);

    expect(snapshot.status).toBe('done');
    expect(events.slice(0, 2).sort()).toEqual(['a:start', 'b:start']);
    expect(events.indexOf('b:done')).toBeLessThan(events.indexOf('a:done'));
    expect(snapshot.context.vars.a).toBe('A');
    expect(snapshot.context.vars.b).toBe('B');
  });

  it('continues when the first OR fork/join branch completes', async () => {
    const actors = {
      'actor:a1:run': createAsyncLogic({
        run: async () => {
          await new Promise((resolve) => setTimeout(resolve, 80));
          return { text: 'A' };
        },
      }),
      'actor:b1:run': createAsyncLogic({
        run: async () => {
          await new Promise((resolve) => setTimeout(resolve, 5));
          return { text: 'B' };
        },
      }),
    };

    const result = compileFlow(forkJoinDoc('logic-or'), { actors });
    expect(result.ok).toBe(true);
    const actor = createActor(result.machine!);
    actor.start();
    const snapshot = await waitForTerminal(actor);

    expect(snapshot.status).toBe('done');
    expect(snapshot.context.vars.b).toBe('B');
    expect(snapshot.context.vars.a).toBeUndefined();
  });

  it('runs subflow branches of a fork concurrently', async () => {
    const doc = documentWith(
      [
        makeNode('start', 'start'),
        makeNode('task', 'fork', {
          execution: { kind: 'instant', steps: [] },
        }),
        makeNode('subflow', 'subA'),
        makeNode('subflow', 'subB'),
        makeNode('logic-and', 'join', { gate: { operands: [] } }),
        makeNode('end', 'end', {
          execution: { kind: 'final', outcome: 'success' },
        }),
        makeNode('start', 'a-start', {}, 'subA'),
        makeNode(
          'task',
          'a-wait',
          {
            execution: { kind: 'wait', wait: { kind: 'delay', durationMs: 40 } },
          },
          'subA',
        ),
        makeNode(
          'end',
          'a-end',
          { execution: { kind: 'final', outcome: 'success' } },
          'subA',
        ),
        makeNode('start', 'b-start', {}, 'subB'),
        makeNode(
          'task',
          'b-wait',
          {
            execution: { kind: 'wait', wait: { kind: 'delay', durationMs: 5 } },
          },
          'subB',
        ),
        makeNode(
          'end',
          'b-end',
          { execution: { kind: 'final', outcome: 'success' } },
          'subB',
        ),
      ],
      [
        makeEdge('e1', 'start', 'fork'),
        makeEdge('e2', 'fork', 'subA'),
        makeEdge('e3', 'fork', 'subB'),
        makeEdge('e4', 'subA', 'join'),
        makeEdge('e5', 'subB', 'join'),
        makeEdge('e6', 'join', 'end', 'out:true'),
        makeEdge('e7', 'a-start', 'a-wait'),
        makeEdge('e8', 'a-wait', 'a-end'),
        makeEdge('e9', 'b-start', 'b-wait'),
        makeEdge('e10', 'b-wait', 'b-end'),
      ],
    );

    const entered: string[] = [];
    const result = compileFlow(doc, {
      onStateEnter: (id) => entered.push(id),
    });
    expect(result.ok).toBe(true);
    const actor = createActor(result.machine!);
    actor.start();
    const snapshot = await waitForTerminal(actor);

    expect(snapshot.status).toBe('done');
    // The fast subflow finishes while the slow one is still running.
    expect(entered.indexOf('b-end')).toBeGreaterThan(-1);
    expect(entered.indexOf('b-end')).toBeLessThan(entered.indexOf('a-end'));
    expect(entered.indexOf('join')).toBeGreaterThan(entered.indexOf('a-end'));
    // Generated parallel regions are not reported as flow states.
    expect(entered.some((id) => id.startsWith('__'))).toBe(false);
  });

  it('uses OR as a merge point for mutually exclusive branches', () => {
    const make = (flag: boolean) => {
      const doc = documentWith(
        [
          makeNode('start', 'start'),
          makeNode('logic-xor', 'check', {
            gate: {
              operands: [],
              branches: [
                { key: 'a', label: 'A' },
                { key: 'b', label: 'B' },
              ],
            },
          }),
          makeNode('task', 'a'),
          makeNode('task', 'b'),
          makeNode('logic-or', 'merge', { gate: { operands: [] } }),
          makeNode('end', 'end', {
            execution: { kind: 'final', outcome: 'success' },
          }),
        ],
        [
          makeEdge('e1', 'start', 'check'),
          {
            ...makeEdge('e2', 'check', 'a', 'out:branch:a'),
            data: { condition: 'vars.flag == true', priority: 0 },
          },
          {
            ...makeEdge('e3', 'check', 'b', 'out:branch:b'),
            data: { condition: 'vars.flag == false', priority: 1 },
          },
          makeEdge('e4', 'check', 'b', 'out:else'),
          makeEdge('e5', 'a', 'merge'),
          makeEdge('e6', 'b', 'merge'),
          makeEdge('e7', 'merge', 'end', 'out:true'),
        ],
      );
      doc.variables = [{ key: 'flag', type: 'boolean', defaultValue: flag }];
      return doc;
    };

    expect(run(make(true)).value).toBe('end');
    expect(run(make(false)).value).toBe('end');
  });

  it('rejects unconditional fan-out without a join', () => {
    const doc = documentWith(
      [
        makeNode('start', 'start'),
        makeNode('task', 'fork', {
          execution: { kind: 'instant', steps: [] },
        }),
        makeNode('end', 'a', {
          execution: { kind: 'final', outcome: 'success' },
        }),
        makeNode('end', 'b', {
          execution: { kind: 'final', outcome: 'success' },
        }),
      ],
      [
        makeEdge('e1', 'start', 'fork'),
        makeEdge('e2', 'fork', 'a'),
        makeEdge('e3', 'fork', 'b'),
      ],
    );

    const diagnostics = validateFlow(doc);
    expect(
      diagnostics.some((item) => item.code === 'E_FANOUT_AMBIGUOUS'),
    ).toBe(true);
    expect(compileFlow(doc).ok).toBe(false);
  });

  it('explains why wait nodes cannot sit inside a fork branch', () => {
    const doc = documentWith(
      [
        makeNode('start', 'start'),
        makeNode('task', 'human', {
          execution: {
            kind: 'wait',
            wait: {
              kind: 'human',
              prompt: '是否继续',
              events: [{ name: 'CONTINUE', label: '继续' }],
              timeoutMs: 60_000,
            },
          },
        }),
        makeNode('task', 'delay', {
          execution: { kind: 'wait', wait: { kind: 'delay', durationMs: 40_000 } },
        }),
        makeNode('logic-or', 'join', { gate: { operands: [] } }),
        makeNode('end', 'end', {
          execution: { kind: 'final', outcome: 'success' },
        }),
      ],
      [
        makeEdge('e1', 'start', 'human'),
        makeEdge('e2', 'start', 'delay'),
        makeEdge('e3', 'human', 'join', 'out:event:CONTINUE'),
        makeEdge('e4', 'delay', 'join'),
        makeEdge('e5', 'join', 'end', 'out:false'),
      ],
    );

    const result = compileFlow(doc);
    expect(result.ok).toBe(false);
    expect(
      result.diagnostics.some(
        (item) =>
          item.code === 'E_FANOUT_AMBIGUOUS' &&
          item.message.includes('等待节点'),
      ),
    ).toBe(true);
  });

  it('waits for an event and writes the event into vars', () => {
    const doc = documentWith(
      [
        makeNode('start', 'start'),
        makeNode('task', 'wait', {
          execution: {
            kind: 'wait',
            wait: {
              kind: 'event',
              events: [{ name: 'APPROVED', assignTo: 'decision' }],
            },
          },
        }),
        makeNode('end', 'end', {
          execution: { kind: 'final', outcome: 'success' },
        }),
      ],
      [
        makeEdge('e1', 'start', 'wait'),
        makeEdge('e2', 'wait', 'end', 'out:event:APPROVED'),
      ],
    );

    const result = compileFlow(doc);
    expect(result.ok).toBe(true);
    const actor = createActor(result.machine!);
    actor.start();
    expect(actor.getSnapshot().value).toBe('wait');

    actor.send({ type: 'APPROVED', reviewer: 'alice' });
    const snapshot = actor.getSnapshot();
    expect(snapshot.status).toBe('done');
    expect(snapshot.value).toBe('end');
    expect(snapshot.context.vars.decision).toMatchObject({
      type: 'APPROVED',
      reviewer: 'alice',
    });
  });

  it('records the failing invoke node in context.meta', async () => {
    const doc = documentWith(
      [
        makeNode('start', 'start'),
        makeNode('task', 'task', {
          execution: {
            kind: 'invoke',
            invoke: {
              id: 'run',
              type: 'ai.complete',
              config: { prompt: 'x', demoError: 'boom' },
            },
          },
        }),
        makeNode('end', 'end', {
          execution: { kind: 'final', outcome: 'success' },
        }),
      ],
      [makeEdge('e1', 'start', 'task'), makeEdge('e2', 'task', 'end')],
    );

    const result = compileFlow(doc);
    expect(result.ok).toBe(true);
    const actor = createActor(result.machine!);
    const terminal = new Promise<{
      status: string;
      value: unknown;
      context: { meta: { outcome?: string; errorNodeId?: string } };
    }>((resolve) => {
      const subscription = actor.subscribe((snapshot) => {
        if (snapshot.status !== 'active') {
          subscription.unsubscribe();
          resolve(snapshot as never);
        }
      });
    });
    actor.start();

    const snapshot = await terminal;
    expect(snapshot.status).toBe('done');
    expect(snapshot.value).toBe('__error');
    expect(snapshot.context.meta.outcome).toBe('failure');
    expect(snapshot.context.meta.errorNodeId).toBe('task');
  });

  it('data.set evaluates {{ vars.x }} expressions and preserves types', () => {
    const doc = documentWith(
      [
        makeNode('start', 'start'),
        makeNode('task', 'task', {
          execution: {
            kind: 'instant',
            steps: [
              {
                id: 'seed',
                type: 'data.set',
                config: { value: { profile: { name: 'Ada' } } },
                assignTo: 'user',
              },
              {
                id: 'copy',
                type: 'data.set',
                config: { value: '{{ vars.user.profile.name }}' },
                assignTo: 'name',
              },
              {
                id: 'copyUser',
                type: 'data.set',
                config: { value: '{{ vars.user }}' },
                assignTo: 'copy',
              },
            ],
          },
        }),
        makeNode('end', 'end', {
          execution: { kind: 'final', outcome: 'success' },
        }),
      ],
      [makeEdge('e1', 'start', 'task'), makeEdge('e2', 'task', 'end')],
    );

    const snapshot = run(doc);
    expect(snapshot.context.vars.name).toBe('Ada');
    expect(snapshot.context.vars.copy).toEqual({ profile: { name: 'Ada' } });
  });

  it('writes invoke output to vars.<nodeId> by default', async () => {
    const doc = documentWith(
      [
        makeNode('start', 'start'),
        makeNode('task', 'task', {
          execution: {
            kind: 'invoke',
            invoke: { id: 'run', type: 'ai.complete', config: { prompt: 'x' } },
          },
        }),
        makeNode('end', 'end', {
          execution: { kind: 'final', outcome: 'success' },
        }),
      ],
      [makeEdge('e1', 'start', 'task'), makeEdge('e2', 'task', 'end')],
    );

    const result = compileFlow(doc);
    expect(result.ok).toBe(true);
    const actor = createActor(result.machine!);
    const terminal = new Promise<{
      status: string;
      context: { vars: Record<string, unknown> };
    }>((resolve) => {
      const subscription = actor.subscribe((snapshot) => {
        if (snapshot.status !== 'active') {
          subscription.unsubscribe();
          resolve(snapshot as never);
        }
      });
    });
    actor.start();

    const snapshot = await terminal;
    expect(snapshot.context.vars.task).toMatchObject({
      text: expect.any(String),
      model: 'demo-model',
    });
  });

  it('ignores valueFrom on data.template steps', () => {
    const doc = documentWith(
      [
        makeNode('start', 'start'),
        makeNode('task', 'task', {
          execution: {
            kind: 'instant',
            steps: [
              {
                id: 'set1',
                type: 'data.set',
                config: { value: 'https://example.com' },
                assignTo: 'url',
              },
              {
                id: 'template1',
                type: 'data.template',
                config: { template: '发送到 {{ vars.url }}' },
                // Stale/accidental valueFrom must not be parsed as JSONata.
                valueFrom: '发送到 {{ vars.url }}',
                assignTo: 'msg',
              },
            ],
          },
        }),
        makeNode('end', 'end', {
          execution: { kind: 'final', outcome: 'success' },
        }),
      ],
      [makeEdge('e1', 'start', 'task'), makeEdge('e2', 'task', 'end')],
    );

    const snapshot = run(doc);
    expect(snapshot.context.vars.msg).toBe('发送到 https://example.com');
  });

  it('invoke valueFrom writes only the selected output field', async () => {
    const doc = documentWith(
      [
        makeNode('start', 'start'),
        makeNode('task', 'task', {
          execution: {
            kind: 'invoke',
            invoke: {
              id: 'run',
              type: 'ai.complete',
              config: { prompt: 'x' },
              assignTo: 'draft',
              valueFrom: 'output.text',
            },
          },
        }),
        makeNode('end', 'end', {
          execution: { kind: 'final', outcome: 'success' },
        }),
      ],
      [makeEdge('e1', 'start', 'task'), makeEdge('e2', 'task', 'end')],
    );

    const result = compileFlow(doc);
    expect(result.ok).toBe(true);
    const actor = createActor(result.machine!);
    const terminal = new Promise<{
      status: string;
      context: { vars: Record<string, unknown> };
    }>((resolve) => {
      const subscription = actor.subscribe((snapshot) => {
        if (snapshot.status !== 'active') {
          subscription.unsubscribe();
          resolve(snapshot as never);
        }
      });
    });
    actor.start();

    const snapshot = await terminal;
    expect(typeof snapshot.context.vars.draft).toBe('string');
    expect(snapshot.context.vars.draft).toContain('示例补全');
  });

  it('skips task nodes marked as skipped', () => {
    const doc = documentWith(
      [
        makeNode('start', 'start'),
        makeNode('task', 'task', {
          ui: { skip: true },
          execution: {
            kind: 'invoke',
            invoke: {
              id: 'run',
              type: 'unknown.action',
              config: { demoError: 'should not run' },
            },
          },
        }),
        makeNode('end', 'end', {
          execution: { kind: 'final', outcome: 'success' },
        }),
      ],
      [makeEdge('e1', 'start', 'task'), makeEdge('e2', 'task', 'end')],
    );

    const snapshot = run(doc);
    expect(snapshot.status).toBe('done');
    expect(snapshot.value).toBe('end');
    expect(snapshot.context.vars.task).toBeUndefined();
  });

  it('skips subflow nodes without entering child states', () => {
    const doc = documentWith(
      [
        makeNode('start', 'root_start'),
        makeNode('subflow', 'group', { ui: { skip: true } }),
        makeNode('end', 'root_end', {
          execution: { kind: 'final', outcome: 'success' },
        }),
        makeNode('start', 'inner_start', {}, 'group'),
        makeNode('task', 'inner_task', {}, 'group'),
        makeNode('end', 'inner_end', {
          execution: { kind: 'final', outcome: 'success' },
        }, 'group'),
      ],
      [
        makeEdge('e1', 'root_start', 'group'),
        makeEdge('e2', 'group', 'root_end'),
        makeEdge('e3', 'inner_start', 'inner_task'),
        makeEdge('e4', 'inner_task', 'inner_end'),
      ],
    );

    const entered: string[] = [];
    const result = compileFlow(doc, {
      onStateEnter: (nodeId) => entered.push(nodeId),
    });
    expect(result.machine).not.toBeNull();
    const actor = createActor(result.machine!);
    actor.start();

    expect(actor.getSnapshot().status).toBe('done');
    expect(entered).toContain('group');
    expect(entered).not.toContain('inner_start');
    expect(entered).not.toContain('inner_task');
  });

  it('compiles nested subflows as compound states', () => {
    const doc = documentWith(
      [
        makeNode('start', 'root_start'),
        makeNode('subflow', 'review'),
        makeNode('end', 'root_end'),
        makeNode('start', 'review_start', {}, 'review'),
        makeNode('task', 'collect', {}, 'review'),
        makeNode('end', 'review_end', {}, 'review'),
      ],
      [
        makeEdge('e1', 'root_start', 'review'),
        makeEdge('e2', 'review', 'root_end'),
        makeEdge('e3', 'review_start', 'collect'),
        makeEdge('e4', 'collect', 'review_end'),
      ],
    );

    const snapshot = run(doc);
    expect(snapshot.status).toBe('done');
    expect(snapshot.value).toBe('root_end');
  });

  it('refuses to compile documents with structural errors', () => {
    const doc = documentWith(
      [
        makeNode('start', 'start'),
        makeNode('start', 'start2'),
        makeNode('task', 'task'),
      ],
      [makeEdge('e1', 'start', 'task')],
    );

    const diagnostics = validateFlow(doc);
    expect(diagnostics.some((item) => item.code === 'E_START_MULTIPLE')).toBe(
      true,
    );

    const result = compileFlow(doc);
    expect(result.ok).toBe(false);
    expect(result.machine).toBeNull();
  });
});
