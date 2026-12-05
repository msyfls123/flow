import { createActor } from 'xstate';
import { describe, expect, it } from 'vitest';
import { compileFlow } from '@/common/compiler';
import { validateFlow } from '@/common/validation';
import { createBlankDocument, createDemoDocument } from './demoDocument';

interface SnapshotView {
  status: string;
  value: unknown;
  context: {
    vars: Record<string, unknown>;
    meta: { outcome?: string };
  };
}

function waitForTerminal(actor: ReturnType<typeof createActor>) {
  return new Promise<SnapshotView>((resolve, reject) => {
    const timer = setTimeout(() => {
      subscription.unsubscribe();
      reject(new Error('demo flow did not finish in time'));
    }, 3000);
    const subscription = actor.subscribe((snapshot) => {
      if (snapshot.status !== 'active') {
        clearTimeout(timer);
        subscription.unsubscribe();
        resolve(snapshot as never);
      }
    });
  });
}

function startAndWait(actor: ReturnType<typeof createActor>) {
  const terminal = waitForTerminal(actor);
  actor.start();
  return terminal;
}

function waitForReview(actor: ReturnType<typeof createActor>) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      subscription.unsubscribe();
      reject(new Error('did not reach review-wait'));
    }, 3000);
    const subscription = actor.subscribe((next) => {
      const value = next.value as { review?: string } | string;
      if (typeof value === 'object' && value?.review === 'review-wait') {
        clearTimeout(timer);
        subscription.unsubscribe();
        resolve();
      }
    });
  });
}

async function runReview(decision: 'APPROVED' | 'REJECTED') {
  const doc = createDemoDocument({ now: 0 });
  const result = compileFlow(doc, { initialVars: { score: 0.6 } });
  expect(result.ok).toBe(true);

  const actor = createActor(result.machine!);
  const reached = waitForReview(actor);
  actor.start();
  await reached;

  const terminal = waitForTerminal(actor);
  actor.send({ type: decision, reviewer: 'alice' });
  return terminal;
}

describe('createDemoDocument', () => {
  it('validates without errors', () => {
    const doc = createDemoDocument({ now: 0 });
    const errors = validateFlow(doc).filter(
      (item) => item.severity === 'error',
    );
    expect(errors).toEqual([]);
  });

  it('creates a blank flow with only a start node', () => {
    const doc = createBlankDocument({ now: 0 });
    expect(doc.nodes).toHaveLength(1);
    expect(doc.nodes[0]).toMatchObject({ id: 'start', type: 'start' });
    expect(doc.edges).toEqual([]);
    expect(doc.meta.tags).toContain('blank');
    expect(
      validateFlow(doc).filter((item) => item.severity === 'error'),
    ).toEqual([]);
  });

  it('lays out notification merge below the review split', () => {
    const doc = createDemoDocument({ now: 0 });
    const byId = new Map(doc.nodes.map((node) => [node.id, node]));
    const heightOf = (id: string) => {
      const node = byId.get(id)!;
      return (
        node.height ??
        node.measured?.height ??
        (node.type.startsWith('logic-') ? 96 : 72)
      );
    };
    const reviewNotify = byId.get('review-notify')!;
    const email = byId.get('notify-email')!;
    const inapp = byId.get('notify-inapp')!;
    const merge = byId.get('join-notify')!;

    expect(email.position.y).toBeGreaterThan(
      reviewNotify.position.y + heightOf('review-notify'),
    );
    expect(inapp.position.y).toBeGreaterThan(
      reviewNotify.position.y + heightOf('review-notify'),
    );
    expect(merge.position.y).toBeGreaterThan(
      Math.max(email.position.y, inapp.position.y),
    );
  });

  it('publishes high scores directly and sends email', async () => {
    const doc = createDemoDocument({ now: 0 });
    const result = compileFlow(doc);
    expect(result.ok).toBe(true);
    expect(result.machine).not.toBeNull();

    const actor = createActor(result.machine!);
    const snapshot = await startAndWait(actor);

    expect(snapshot.status).toBe('done');
    expect(snapshot.value).toBe('end-ok');
    expect(snapshot.context.meta.outcome).toBe('success');
    expect(snapshot.context.vars.approved).toBe(true);
    expect(snapshot.context.vars.published).toBe(true);
    expect(snapshot.context.vars.emailResult).toBeDefined();
    expect(snapshot.context.vars.notified).toBeUndefined();
    expect(snapshot.context.vars.agenda).toBe('季度复盘 · 自动生成议程');
    expect(snapshot.context.vars.materials).toEqual([
      '用户访谈',
      '数据看板',
    ]);
  });

  it('marks low scores as failed and sends in-app notification', async () => {
    const doc = createDemoDocument({ now: 0 });
    const result = compileFlow(doc, { initialVars: { score: 0.1 } });
    expect(result.ok).toBe(true);

    const actor = createActor(result.machine!);
    const snapshot = await startAndWait(actor);

    expect(snapshot.status).toBe('done');
    expect(snapshot.value).toBe('end-fail');
    expect(snapshot.context.vars.approved).toBe(false);
    expect(snapshot.context.vars.published).toBeUndefined();
    expect(snapshot.context.vars.notified).toBe(true);
    expect(snapshot.context.vars.emailResult).toBeUndefined();
  });

  it('publishes after human approval and sends email', async () => {
    const snapshot = await runReview('APPROVED');

    expect(snapshot.status).toBe('done');
    expect(snapshot.value).toBe('end-ok');
    expect(snapshot.context.vars.reviewDecision).toMatchObject({
      type: 'APPROVED',
      reviewer: 'alice',
    });
    expect(snapshot.context.vars.reviewed).toBe(true);
    expect(snapshot.context.vars.approved).toBe(true);
    expect(snapshot.context.vars.published).toBe(true);
    expect(snapshot.context.vars.emailResult).toBeDefined();
    expect(snapshot.context.vars.notified).toBeUndefined();
  });

  it('fails after human rejection and sends in-app notification', async () => {
    const snapshot = await runReview('REJECTED');

    expect(snapshot.status).toBe('done');
    expect(snapshot.value).toBe('end-fail');
    expect(snapshot.context.vars.reviewDecision).toMatchObject({
      type: 'REJECTED',
      reviewer: 'alice',
    });
    expect(snapshot.context.vars.reviewed).toBe(true);
    expect(snapshot.context.vars.approved).toBe(false);
    expect(snapshot.context.vars.notified).toBe(true);
    expect(snapshot.context.vars.emailResult).toBeUndefined();
  });
});
