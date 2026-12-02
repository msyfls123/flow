import { createActor } from 'xstate';
import { describe, expect, it } from 'vitest';
import { compileFlow } from '@/core/compiler';
import { validateFlow } from '@/core/validation';
import { createDemoDocument } from './demoDocument';

function waitForDone(actor: ReturnType<typeof createActor>) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      subscription.unsubscribe();
      reject(new Error('demo flow did not finish in time'));
    }, 3000);
    const subscription = actor.subscribe((snapshot) => {
      if (snapshot.status === 'done' || snapshot.status === 'error') {
        clearTimeout(timer);
        subscription.unsubscribe();
        resolve(snapshot);
      }
    });
    actor.start();
  });
}

describe('createDemoDocument', () => {
  it('validates without errors', () => {
    const doc = createDemoDocument({ now: 0 });
    const errors = validateFlow(doc).filter(
      (item) => item.severity === 'error',
    );
    expect(errors).toEqual([]);
  });

  it('compiles and runs the AND/OR/XOR/NOT showcase to success', async () => {
    const doc = createDemoDocument({ now: 0 });
    const result = compileFlow(doc);
    expect(result.ok).toBe(true);
    expect(result.machine).not.toBeNull();

    const actor = createActor(result.machine!);
    const snapshot = (await waitForDone(actor)) as {
      status: string;
      value: unknown;
      context: { vars: Record<string, unknown>; meta: { outcome?: string } };
    };

    expect(snapshot.status).toBe('done');
    expect(snapshot.value).toBe('end-ok');
    expect(snapshot.context.meta.outcome).toBe('success');

    // Template interpolation resolved `vars.topic`.
    expect(snapshot.context.vars.agenda).toBe('季度复盘 · 自动生成议程');
    // AND branch: invoke + instant both completed.
    expect(snapshot.context.vars.draft).toBeDefined();
    expect(snapshot.context.vars.materials).toEqual([
      '用户访谈',
      '数据看板',
    ]);
    // XOR picked the high-score branch.
    expect(snapshot.context.vars.published).toBe(true);
    // OR executed the first branch (email invoke).
    expect(snapshot.context.vars.emailResult).toBeDefined();
    expect(snapshot.context.vars.notified).toBeUndefined();
  });
});
