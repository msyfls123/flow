import { EMPTY, Subject, scan, switchMap, timer } from 'rxjs';
import type { FlowDocument } from '@/common/model';

export interface SaveSchedulerCallbacks {
  save: (doc: FlowDocument, expectedVersion: number) => Promise<FlowDocument>;
  /** Called when a save request actually starts (not when it is queued). */
  onSaving?: () => void;
  onSaved: (saved: FlowDocument, pending: boolean) => void;
  onError: (error: unknown) => void;
}

export interface PersistenceScheduler {
  schedule(doc: FlowDocument): void;
  /** Manual save. `urgent` bypasses chunk throttling (e.g. beforeunload). */
  flush(urgent?: boolean): void;
  stop(): void;
}

export const DEFAULT_CHUNK_MS = 30_000;
export const DEFAULT_SAVE_THRESHOLD = 20;
export const DEFAULT_FORCE_AFTER_MS = 5 * 60_000;

/**
 * localStorage writes stay debounced: they are local and cheap, and delaying
 * them by a chunk would risk losing data on a quick tab close.
 */
export interface DebouncedSchedulerOptions extends SaveSchedulerCallbacks {
  delayMs?: number;
  maxDelayMs?: number;
}

export function createDebouncedSaveScheduler({
  save,
  onSaving,
  onSaved,
  onError,
  delayMs = 600,
  maxDelayMs = 5000,
}: DebouncedSchedulerOptions): PersistenceScheduler {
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

    onSaving?.();
    save(doc, doc.version)
      .then((saved) => onSaved(saved, Boolean(pending)))
      .catch(onError);
  };

  return {
    schedule(doc) {
      pending = doc;
      const now = Date.now();
      if (!firstDirtyAt) firstDirtyAt = now;
      if (timer) clearTimeout(timer);
      const elapsed = now - firstDirtyAt;
      timer = setTimeout(
        flush,
        Math.max(0, Math.min(delayMs, maxDelayMs - elapsed)),
      );
    },
    flush() {
      flush();
    },
    stop() {
      if (timer) clearTimeout(timer);
      timer = undefined;
      pending = undefined;
    },
  };
}

export interface ChunkedSchedulerOptions extends SaveSchedulerCallbacks {
  chunkMs?: number;
  threshold?: number;
  forceAfterMs?: number;
  now?: () => number;
}

interface SchedulerState {
  pending?: FlowDocument;
  submits: number;
  saving: boolean;
  chunkActive: boolean;
  chunkStartedAt: number;
  overSince?: number;
  lastVersion?: number;
  /** A manual save was requested while a write was in flight. */
  pendingUrgent?: boolean;
}

type SchedulerEvent =
  | { type: 'schedule'; doc: FlowDocument; at: number }
  | { type: 'flush'; urgent?: boolean; at: number }
  | { type: 'chunk'; at: number }
  | { type: 'saved'; saved: FlowDocument; at: number }
  | { type: 'failed'; error: unknown; doc: FlowDocument; at: number };

type Effect =
  | { type: 'start-timer' }
  | { type: 'stop-timer' }
  | { type: 'save'; doc: FlowDocument; expectedVersion: number }
  | { type: 'notify-saved'; saved: FlowDocument; pending: boolean }
  | { type: 'notify-error'; error: unknown };

interface Step {
  state: SchedulerState;
  effects: Effect[];
}

/**
 * Cloud saves are limited to one write per 30s chunk. A chunk that contains
 * more than `threshold` edit submissions is treated as a burst and skipped;
 * the last document is written when a quieter chunk ends, or after five
 * minutes of uninterrupted bursts.
 */
export function createChunkedSaveScheduler({
  save,
  onSaving,
  onSaved,
  onError,
  chunkMs = DEFAULT_CHUNK_MS,
  threshold = DEFAULT_SAVE_THRESHOLD,
  forceAfterMs = DEFAULT_FORCE_AFTER_MS,
  now = Date.now,
}: ChunkedSchedulerOptions): PersistenceScheduler {
  const events$ = new Subject<SchedulerEvent>();
  /**
   * A chunk is a restartable timer rather than `bufferTime`: manual/urgent
   * saves can end a chunk mid-window and every save starts a fresh window,
   * which fixed `bufferTime` boundaries cannot express. Counting `submits` in
   * `scan` also avoids buffering large FlowDocument snapshots.
   */
  const chunkTrigger$ = new Subject<number | null>();
  const chunkTimerSubscription = chunkTrigger$
    .pipe(switchMap((delay) => (delay === null ? EMPTY : timer(delay))))
    .subscribe(() => {
      events$.next({ type: 'chunk', at: now() });
    });

  const initialState: SchedulerState = {
    submits: 0,
    saving: false,
    chunkActive: false,
    chunkStartedAt: 0,
  };

  const beginSave = (state: SchedulerState): Step => {
    const doc = state.pending;
    if (!doc) return { state, effects: [] };
    return {
      state: {
        ...state,
        pending: undefined,
        submits: 0,
        saving: true,
        chunkActive: false,
        chunkStartedAt: 0,
        pendingUrgent: false,
      },
      effects: [
        { type: 'stop-timer' },
        {
          type: 'save',
          doc,
          expectedVersion: state.lastVersion ?? doc.version,
        },
      ],
    };
  };

  const ensureChunk = (state: SchedulerState, at: number): Step => {
    if (state.saving || state.chunkActive) {
      return { state, effects: [] };
    }
    return {
      state: { ...state, chunkActive: true, chunkStartedAt: at },
      effects: [{ type: 'start-timer' }],
    };
  };

  const reduce = (state: SchedulerState, event: SchedulerEvent): Step => {
    switch (event.type) {
      case 'schedule': {
        const next = {
          ...state,
          pending: event.doc,
          submits: state.submits + 1,
        };
        return ensureChunk(next, event.at);
      }

      case 'flush': {
        if (!state.pending) return { state, effects: [] };
        const next = {
          ...state,
          submits: state.submits + 1,
          pendingUrgent: state.pendingUrgent || Boolean(event.urgent),
        };
        if (state.saving) {
          // Save the pending document as soon as the in-flight write finishes.
          return { state: next, effects: [] };
        }
        if (event.urgent || next.submits <= threshold) {
          return beginSave(next);
        }
        return ensureChunk(next, event.at);
      }

      case 'chunk': {
        if (state.saving) return { state, effects: [] };
        if (!state.pending) {
          return {
            state: {
              ...state,
              submits: 0,
              chunkActive: false,
              chunkStartedAt: 0,
              overSince: undefined,
              pendingUrgent: false,
            },
            effects: [],
          };
        }
        if (state.submits <= threshold) {
          return beginSave({ ...state, overSince: undefined });
        }

        const overSince = state.overSince ?? state.chunkStartedAt;
        if (event.at - overSince >= forceAfterMs) {
          return beginSave({ ...state, overSince });
        }

        return {
          state: {
            ...state,
            submits: 0,
            chunkActive: true,
            chunkStartedAt: event.at,
            overSince,
          },
          effects: [{ type: 'start-timer' }],
        };
      }

      case 'saved': {
        const hasMore = Boolean(state.pending) || state.submits > 0;
        const effects: Effect[] = [
          { type: 'notify-saved', saved: event.saved, pending: hasMore },
        ];
        const base: SchedulerState = {
          ...state,
          saving: false,
          lastVersion: event.saved.version,
          overSince: undefined,
        };

        if (hasMore && state.pendingUrgent && state.pending) {
          // A manual save was requested during the in-flight write: start the
          // next save immediately instead of waiting for the next chunk.
          const step = beginSave({ ...base, pendingUrgent: false });
          return { state: step.state, effects: [...effects, ...step.effects] };
        }

        if (hasMore) {
          effects.push({ type: 'start-timer' });
          return {
            state: {
              ...base,
              chunkActive: true,
              chunkStartedAt: event.at,
            },
            effects,
          };
        }

        return {
          state: {
            ...base,
            chunkActive: false,
            chunkStartedAt: 0,
            submits: 0,
            pendingUrgent: false,
          },
          effects,
        };
      }

      case 'failed': {
        const next: SchedulerState = {
          ...state,
          saving: false,
          pending: state.pending ?? event.doc,
          chunkActive: true,
          chunkStartedAt: event.at,
          pendingUrgent: false,
        };
        return {
          state: next,
          effects: [
            { type: 'notify-error', error: event.error },
            { type: 'start-timer' },
          ],
        };
      }
    }
  };

  const execute = (effect: Effect) => {
    switch (effect.type) {
      case 'start-timer':
        chunkTrigger$.next(chunkMs);
        break;
      case 'stop-timer':
        chunkTrigger$.next(null);
        break;
      case 'save':
        onSaving?.();
        save(effect.doc, effect.expectedVersion)
          .then((saved) => {
            events$.next({ type: 'saved', saved, at: now() });
          })
          .catch((error: unknown) => {
            events$.next({
              type: 'failed',
              error,
              doc: effect.doc,
              at: now(),
            });
          });
        break;
      case 'notify-saved':
        onSaved(effect.saved, effect.pending);
        break;
      case 'notify-error':
        onError(effect.error);
        break;
    }
  };

  const subscription = events$
    .pipe(
      scan(
        (step: Step, event: SchedulerEvent) => reduce(step.state, event),
        { state: initialState, effects: [] } satisfies Step,
      ),
    )
    .subscribe((step) => {
      for (const effect of step.effects) execute(effect);
    });

  return {
    schedule(doc) {
      events$.next({ type: 'schedule', doc, at: now() });
    },
    flush(urgent) {
      events$.next({ type: 'flush', urgent, at: now() });
    },
    stop() {
      chunkTrigger$.next(null);
      chunkTimerSubscription.unsubscribe();
      subscription.unsubscribe();
      events$.complete();
    },
  };
}
