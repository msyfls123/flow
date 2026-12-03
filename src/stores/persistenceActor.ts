import { createCallbackLogic } from 'xstate';
import type { FlowDocument } from '@/core/model';
import {
  FlowVersionConflictError,
  getFlowRepository,
  type FlowRepository,
} from '@/core/persistence';

export type PersistenceEvent =
  | { type: 'persist.schedule'; doc: FlowDocument }
  | { type: 'persist.flush' };

export type PersistenceResultEvent =
  | { type: 'SAVE_SUCCESS'; version: number; updatedAt: number }
  | { type: 'SAVE_ERROR'; message: string };

export interface PersistenceConfig {
  repository?: FlowRepository;
  delayMs: number;
  maxDelayMs: number;
}

function errorMessage(error: unknown): string {
  if (error instanceof FlowVersionConflictError) {
    return `保存冲突：当前版本为 ${error.currentVersion}，请刷新后重试`;
  }
  if (error instanceof Error) return error.message;
  return '保存失败';
}

/**
 * Debounces localStorage writes. The repository executes synchronously under
 * the hood, so a flush triggered by `beforeunload` still writes before unload.
 */
export function createPersistenceActor({
  repository,
  delayMs,
  maxDelayMs,
}: PersistenceConfig) {
  return createCallbackLogic<PersistenceEvent>(({ receive, sendBack }) => {
    const target = () => repository ?? getFlowRepository();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pending: FlowDocument | undefined;
    let firstDirtyAt = 0;

    const flush = () => {
      if (timer) {
        clearTimeout(timer);
        timer = undefined;
      }
      if (!pending) return;

      const doc = pending;
      pending = undefined;
      firstDirtyAt = 0;

      target()
        .save(doc, doc.version)
        .then((saved) => {
          sendBack({
            type: 'SAVE_SUCCESS',
            version: saved.version,
            updatedAt: saved.meta.updatedAt,
          } satisfies PersistenceResultEvent);
        })
        .catch((error: unknown) => {
          sendBack({
            type: 'SAVE_ERROR',
            message: errorMessage(error),
          } satisfies PersistenceResultEvent);
        });
    };

    receive((event) => {
      if (event.type === 'persist.flush') {
        flush();
        return;
      }

      pending = event.doc;

      const now = Date.now();
      if (!firstDirtyAt) firstDirtyAt = now;

      if (timer) clearTimeout(timer);

      const elapsed = now - firstDirtyAt;
      const wait = Math.max(0, Math.min(delayMs, maxDelayMs - elapsed));
      timer = setTimeout(flush, wait);
    });

    return () => {
      if (timer) clearTimeout(timer);
    };
  });
}

export const persistenceActor = createPersistenceActor({
  delayMs: 600,
  maxDelayMs: 5000,
});
