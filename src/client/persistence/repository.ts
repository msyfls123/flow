import type {
  FlowDocument,
  FlowSummary,
  FlowVersionSummary,
  ListQuery,
  Page,
} from '@/common/model';

export class FlowVersionConflictError extends Error {
  constructor(public readonly currentVersion: number) {
    super(`Flow version conflict (current version: ${currentVersion})`);
    this.name = 'FlowVersionConflictError';
  }
}

export interface FlowRepository {
  readonly mode: 'demo' | 'cloud';
  list(query?: ListQuery): Promise<Page<FlowSummary>>;
  get(id: string): Promise<FlowDocument | null>;
  create(doc: FlowDocument): Promise<FlowDocument>;
  save(doc: FlowDocument, expectedVersion: number): Promise<FlowDocument>;
  delete(id: string): Promise<void>;
  duplicate(id: string): Promise<FlowDocument>;
  listVersions(id: string): Promise<FlowVersionSummary[]>;
  getVersion(id: string, version: number): Promise<FlowDocument | null>;
  /** Restores a version as a new snapshot and returns the new document. */
  restoreVersion(id: string, version: number): Promise<FlowDocument>;
}
