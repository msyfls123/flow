import type {
  RunEventInput,
  RunStartInput,
  RunStateView,
} from '@/common/run/types';
import type { RunIndexSummary } from '@/common/run/history';
import type { RunEventResult } from './RunDO';

export interface RunDoStub {
  start(input: RunStartInput): Promise<RunStateView>;
  getState(ownerId?: string): Promise<RunStateView>;
  resyncIndex(ownerId: string): Promise<RunIndexSummary | null>;
  sendEvent(input: RunEventInput): Promise<RunEventResult>;
  cancel(ownerId: string): Promise<RunStateView>;
  describeApproval(
    token: string,
  ): Promise<
    | {
        ok: true;
        eventName: string;
        eventLabel?: string;
        nodeLabel?: string;
        expiresAt: number;
      }
    | { ok: false; code: string; message: string }
  >;
  handleApproval(
    token: string,
  ): Promise<
    | { ok: true; state: RunStateView }
    | { ok: false; code: string; message: string }
  >;
}

export function runStub(env: Env, id: string): RunDoStub {
  return env.RUN_DO.get(env.RUN_DO.idFromName(id)) as unknown as RunDoStub;
}
