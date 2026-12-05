import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  createDefaultDocument,
  createNode,
  type FlowDocument,
} from '@/common/model';
import { validateFlow } from '@/common/validation';
import {
  defaultActionRegistry,
  validateActionStep,
} from './registry';
import type { ActionDefinition } from './types';

const cloudOnly: ActionDefinition = {
  type: 'test.cloudOnly',
  label: 'Cloud Only',
  category: 'data',
  availability: 'cloud',
  schema: z.object({}),
  fields: [],
  async execute() {
    return { value: null };
  },
};
const cloudOnlyRegistry = new Map(defaultActionRegistry);
cloudOnlyRegistry.set(cloudOnly.type, cloudOnly);

const context = {
  meta: { runId: 'run', flowId: 'flow', nodeId: 'node', stepId: 'step' },
  signal: new AbortController().signal,
};

describe('action registry', () => {
  it('validates config and availability', () => {
    expect(
      validateActionStep(
        {
          id: 'a',
          type: 'ai.complete',
          config: { prompt: 'hello' },
        },
        { mode: 'demo' },
      ).ok,
    ).toBe(true);

    expect(
      validateActionStep(
        { id: 'a', type: 'unknown.action', config: {} },
        { mode: 'demo' },
      ).ok,
    ).toBe(false);

    expect(
      validateActionStep(
        { id: 'a', type: 'test.cloudOnly', config: {} },
        { mode: 'demo', registry: cloudOnlyRegistry },
      ).ok,
    ).toBe(false);

    // r2.* is now available in Demo mode through the in-browser R2 mock.
    expect(
      validateActionStep(
        { id: 'a', type: 'r2.putObject', config: { key: 'k' } },
        { mode: 'demo' },
      ).ok,
    ).toBe(true);

    expect(
      validateActionStep(
        { id: 'a', type: 'data.set', config: {} },
        { mode: 'demo', requireAsync: true },
      ).ok,
    ).toBe(false);

    expect(
      validateActionStep(
        { id: 'a', type: 'ai.classify', config: { labels: ['a', 'b'] } },
        { mode: 'demo', requireAsync: true },
      ).ok,
    ).toBe(true);
  });

  it('runs the built-in demo implementations', async () => {
    const complete = defaultActionRegistry.get('ai.complete')!;
    const completeOutput = await complete.execute({
      config: { prompt: '写给 {{ vars.topic }} 的提纲' },
      vars: { topic: '季度复盘' },
      ...context,
    });
    expect(completeOutput.value).toMatchObject({
      model: 'demo-model',
    });
    expect(
      (completeOutput.value as { text: string }).text,
    ).toContain('季度复盘');

    const template = defaultActionRegistry.get('data.template')!;
    const templateOutput = await template.execute({
      config: { template: 'Hi {{ vars.name }}' },
      vars: { name: 'Ada' },
      ...context,
    });
    expect(templateOutput.value).toBe('Hi Ada');
  });

  it('reports invalid action steps during document validation', () => {
    const node = createNode('task', { x: 0, y: 0 });
    const doc: FlowDocument = {
      ...createDefaultDocument({ now: 0 }),
      nodes: [
        {
          id: 'start',
          type: 'start',
          position: { x: 0, y: 0 },
          data: { label: '开始' },
        },
        {
          ...node,
          id: 'task',
          data: {
            ...node.data,
            execution: {
              kind: 'instant',
              steps: [{ id: 's1', type: 'unknown.action', config: {} }],
            },
          },
        },
        {
          id: 'end',
          type: 'end',
          position: { x: 0, y: 0 },
          data: { label: '结束', execution: { kind: 'final', outcome: 'success' } },
        },
      ],
      edges: [
        {
          id: 'e1',
          source: 'start',
          target: 'task',
          sourceHandle: 'out',
          targetHandle: 'in',
          type: 'custom',
        },
        {
          id: 'e2',
          source: 'task',
          target: 'end',
          sourceHandle: 'out',
          targetHandle: 'in',
          type: 'custom',
        },
      ],
    };

    expect(
      validateFlow(doc, { mode: 'demo' }).some(
        (item) => item.code === 'E_ACTION_CONFIG',
      ),
    ).toBe(true);
  });
});
