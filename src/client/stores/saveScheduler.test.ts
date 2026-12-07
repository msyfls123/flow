import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FlowDocument } from '@/common/model';
import {
  createChunkedSaveScheduler,
  createDebouncedSaveScheduler,
} from './saveScheduler';

function makeDoc(version = 1, title = '流程'): FlowDocument {
  return {
    schemaVersion: 1,
    id: 'flow_scheduler_test',
    version,
    meta: {
      title,
      tags: [],
      createdAt: 1,
      updatedAt: 1,
    },
    variables: [],
    nodes: [],
    edges: [],
    viewport: { x: 0, y: 0, zoom: 1 },
    settings: {
      direction: 'TB',
      allowCycles: false,
      maxSteps: 100,
      layout: {
        engine: 'd3-hierarchy',
        nodeGap: 40,
        rankGap: 80,
        componentGap: 120,
      },
    },
  };
}

function setupChunked() {
  const saved: FlowDocument[] = [];
  const savedPending: boolean[] = [];
  const saving = vi.fn();
  const errors: unknown[] = [];
  const save = vi.fn(
    async (doc: FlowDocument, expectedVersion: number) => ({
      ...doc,
      version: expectedVersion + 1,
      meta: { ...doc.meta, updatedAt: Date.now() },
    }),
  );
  const scheduler = createChunkedSaveScheduler({
    save,
    onSaving: saving,
    onSaved: (doc, pending) => {
      saved.push(doc);
      savedPending.push(pending);
    },
    onError: (error) => errors.push(error),
  });
  return { scheduler, save, saving, saved, savedPending, errors };
}

async function advance(ms: number): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe('chunked save scheduler', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('saves once per quiet 30s chunk', async () => {
    const { scheduler, save, saving, saved, savedPending } = setupChunked();

    scheduler.schedule(makeDoc(1, 'a'));
    await advance(29_000);
    expect(save).not.toHaveBeenCalled();
    expect(saving).not.toHaveBeenCalled();

    scheduler.schedule(makeDoc(1, 'b'));
    await advance(1_000);

    expect(saving).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][0].meta.title).toBe('b');
    expect(save.mock.calls[0][1]).toBe(1);
    expect(saved).toHaveLength(1);
    expect(savedPending).toEqual([false]);
  });

  it('defers a burst and saves on the next quiet chunk', async () => {
    const { scheduler, save } = setupChunked();

    for (let index = 0; index < 25; index += 1) {
      scheduler.schedule(makeDoc(1, `burst-${index}`));
    }
    await advance(30_000);
    expect(save).not.toHaveBeenCalled();

    scheduler.schedule(makeDoc(1, 'quiet'));
    await advance(30_000);

    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][0].meta.title).toBe('quiet');
  });

  it('forces a save after five minutes of continuous bursts', async () => {
    const { scheduler, save } = setupChunked();

    for (let chunk = 0; chunk < 10; chunk += 1) {
      for (let index = 0; index < 21; index += 1) {
        scheduler.schedule(makeDoc(1, `burst-${chunk}-${index}`));
      }
      await advance(30_000);
    }

    expect(save).toHaveBeenCalledTimes(1);
  });

  it('lets manual save through when the chunk is quiet', async () => {
    const { scheduler, save, saved } = setupChunked();

    scheduler.schedule(makeDoc(1, 'manual'));
    await advance(5_000);
    scheduler.flush();
    await flushMicrotasks();

    expect(save).toHaveBeenCalledTimes(1);
    expect(saved).toHaveLength(1);

    // A save starts a fresh chunk; the next quiet chunk saves again.
    scheduler.schedule(makeDoc(2, 'after'));
    await advance(30_000);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('defers manual save when the current chunk is a burst', async () => {
    const { scheduler, save } = setupChunked();

    for (let index = 0; index < 21; index += 1) {
      scheduler.schedule(makeDoc(1, `burst-${index}`));
    }
    scheduler.flush();
    await advance(30_000);
    expect(save).not.toHaveBeenCalled();

    scheduler.schedule(makeDoc(1, 'quiet'));
    await advance(30_000);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('urgent flush bypasses the burst threshold', async () => {
    const { scheduler, save } = setupChunked();

    for (let index = 0; index < 40; index += 1) {
      scheduler.schedule(makeDoc(1, `burst-${index}`));
    }
    scheduler.flush(true);
    await flushMicrotasks();

    expect(save).toHaveBeenCalledTimes(1);
  });

  it('uses the latest saved version for optimistic locking', async () => {
    const { scheduler, save } = setupChunked();

    scheduler.schedule(makeDoc(1, 'first'));
    await advance(30_000);

    scheduler.schedule(makeDoc(1, 'second'));
    await advance(30_000);

    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1][1]).toBe(2);
  });

  it('reports pending edits that arrive during an in-flight save', async () => {
    let resolveSave: ((doc: FlowDocument) => void) | undefined;
    const save = vi.fn(
      (doc: FlowDocument) =>
        new Promise<FlowDocument>((resolve) => {
          resolveSave = (saved) => resolve(saved);
        }),
    );
    const savedPending: boolean[] = [];
    const scheduler = createChunkedSaveScheduler({
      save,
      onSaved: (_saved, pending) => savedPending.push(pending),
      onError: () => {},
    });

    scheduler.schedule(makeDoc(1, 'first'));
    await advance(30_000);
    expect(save).toHaveBeenCalledTimes(1);

    scheduler.schedule(makeDoc(1, 'second'));
    resolveSave?.({ ...makeDoc(2, 'first'), version: 2 });
    await flushMicrotasks();

    expect(savedPending).toEqual([true]);

    await advance(30_000);
    expect(save).toHaveBeenCalledTimes(2);
  });
  it('saves pending edits right after an in-flight save when manual save is requested', async () => {
    const resolvers: Array<(doc: FlowDocument) => void> = [];
    const save = vi.fn(
      (doc: FlowDocument, _expectedVersion: number) =>
        new Promise<FlowDocument>((resolve) => {
          resolvers.push((saved) => resolve(saved));
        }),
    );
    const scheduler = createChunkedSaveScheduler({
      save,
      onSaved: () => {},
      onError: () => {},
    });

    scheduler.schedule(makeDoc(1, 'first'));
    await advance(30_000);
    expect(save).toHaveBeenCalledTimes(1);

    scheduler.schedule(makeDoc(1, 'second'));
    scheduler.flush(true);

    resolvers[0]?.({ ...makeDoc(2, 'first'), version: 2 });
    await flushMicrotasks();

    // The second write starts without waiting for the next 30s chunk.
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1][0].meta.title).toBe('second');
    expect(save.mock.calls[1][1]).toBe(2);
  });
});

describe('debounced save scheduler', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('writes localStorage after the debounce window', async () => {
    const save = vi.fn(async (doc: FlowDocument) => doc);
    const scheduler = createDebouncedSaveScheduler({
      save,
      onSaved: () => {},
      onError: () => {},
      delayMs: 600,
    });

    scheduler.schedule(makeDoc());
    await advance(599);
    expect(save).not.toHaveBeenCalled();
    await advance(1);
    expect(save).toHaveBeenCalledTimes(1);
  });
});
