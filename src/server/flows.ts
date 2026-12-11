import type { FlowDocument, FlowVersionSummary } from '@/common/model';
import type {
  RunIndexDetail,
  RunIndexListInput,
  RunIndexPage,
  RunIndexSummary,
} from '@/common/run/history';
import type {
  DeleteOutcome,
  SaveOutcome,
} from './FlowDO';
import type { FlowOwner } from './d1';
import { apiError } from './http';

/**
 * RPC stubs rewrite return types structurally; `FlowDocument` comes from React
 * Flow and is not recognised as `Rpc.Serializable`, which would turn these
 * methods into `never`. Declare the wire surface explicitly instead.
 */
export interface FlowDoStub {
  getDoc(userId: string): Promise<FlowDocument | null>;
  saveDoc(
    doc: FlowDocument,
    expectedVersion: number,
    user: FlowOwner,
  ): Promise<SaveOutcome>;
  listVersions(userId: string): Promise<FlowVersionSummary[] | null>;
  getVersion(userId: string, version: number): Promise<FlowDocument | null>;
  restoreVersion(version: number, user: FlowOwner): Promise<SaveOutcome>;
  delete(userId: string): Promise<DeleteOutcome>;
  upsertRun(summary: RunIndexSummary): Promise<void>;
  listRuns(
    userId: string,
    input?: RunIndexListInput,
  ): Promise<RunIndexPage | null>;
  getRun(userId: string, runId: string): Promise<RunIndexDetail | null>;
}

export function flowStub(env: Env, id: string): FlowDoStub {
  return env.FLOW_DO.get(
    env.FLOW_DO.idFromName(id),
  ) as unknown as FlowDoStub;
}

export function saveOutcomeError(outcome: SaveOutcome): Response | null {
  if (outcome.ok) return null;
  switch (outcome.code) {
    case 'conflict':
      return apiError(
        409,
        'FLOW_VERSION_CONFLICT',
        '流程已在其他位置更新',
        { currentVersion: outcome.currentVersion },
      );
    case 'forbidden':
      return apiError(403, 'FORBIDDEN', '无权访问该流程');
    case 'not_found':
      return apiError(404, 'FLOW_NOT_FOUND', '流程不存在');
  }
}
