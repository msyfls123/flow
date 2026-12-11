import { createCallbackLogic } from 'xstate';
import type { FlowDocument } from '@/common/model';
import {
  FlowNotFoundError,
  FlowVersionConflictError,
  getFlowRepository,
  type FlowRepository,
} from '@/client/persistence';
import {
  createChunkedSaveScheduler,
  createDebouncedSaveScheduler,
  type PersistenceScheduler,
  type SaveSchedulerCallbacks,
} from './saveScheduler';

export type PersistenceEvent =
  | { type: 'persist.schedule'; doc: FlowDocument }
  | { type: 'persist.flush'; urgent?: boolean }
  | { type: 'persist.cancel' };

export type PersistenceResultEvent =
  | { type: 'SAVE_START' }
  | {
      type: 'SAVE_SUCCESS';
      version: number;
      updatedAt: number;
      pending?: boolean;
    }
  | { type: 'SAVE_ERROR'; message: string; code?: 'not_found' };

export interface PersistenceConfig {
  repository?: FlowRepository;
  /** localStorage debounce window. */
  delayMs: number;
  /** localStorage forced write interval. */
  maxDelayMs: number;
  /** Cloud chunk length; defaults to 30s. */
  chunkMs?: number;
  /** Maximum submissions per cloud chunk before deferring. */
  threshold?: number;
  /** Force a cloud save after this long of continuous bursts. */
  forceAfterMs?: number;
}

function errorMessage(error: unknown): string {
  if (error instanceof FlowVersionConflictError) {
    return `保存冲突：当前版本为 ${error.currentVersion}，请刷新后重试`;
  }
  if (error instanceof Error) return error.message;
  return '保存失败';
}

/**
 * Chooses the persistence strategy for the active repository: localStorage
 * keeps the fast debounce, while cloud saves run through 30s chunks so a user
 * dragging nodes for a minute does not hammer the DO/D1.
 */
export function createPersistenceActor({
  repository,
  delayMs,
  maxDelayMs,
  chunkMs,
  threshold,
  forceAfterMs,
}: PersistenceConfig) {
  return createCallbackLogic<PersistenceEvent>(({ receive, sendBack }) => {
    const target = () => repository ?? getFlowRepository();
    let scheduler: PersistenceScheduler | undefined;

    const callbacks = (): SaveSchedulerCallbacks => ({
      save: (doc, expectedVersion) => target().save(doc, expectedVersion),
      onSaving: () => {
        sendBack({ type: 'SAVE_START' } satisfies PersistenceResultEvent);
      },
      onSaved: (saved, pending) => {
        sendBack({
          type: 'SAVE_SUCCESS',
          version: saved.version,
          updatedAt: saved.meta.updatedAt,
          pending,
        } satisfies PersistenceResultEvent);
      },
      onError: (error) => {
        sendBack({
          type: 'SAVE_ERROR',
          message: errorMessage(error),
          code: error instanceof FlowNotFoundError ? 'not_found' : undefined,
        } satisfies PersistenceResultEvent);
      },
    });

    const resolveScheduler = (): PersistenceScheduler => {
      if (!scheduler) {
        scheduler =
          target().mode === 'cloud'
            ? createChunkedSaveScheduler({
                ...callbacks(),
                chunkMs,
                threshold,
                forceAfterMs,
              })
            : createDebouncedSaveScheduler({
                ...callbacks(),
                delayMs,
                maxDelayMs,
              });
      }
      return scheduler;
    };

    receive((event) => {
      if (event.type === 'persist.cancel') {
        scheduler?.stop();
        scheduler = undefined;
      } else if (event.type === 'persist.flush') {
        resolveScheduler().flush(event.urgent);
      } else {
        resolveScheduler().schedule(event.doc);
      }
    });

    return () => {
      scheduler?.stop();
    };
  });
}

export const persistenceActor = createPersistenceActor({
  delayMs: 600,
  maxDelayMs: 5000,
});
