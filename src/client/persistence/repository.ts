import type { FlowDocument, FlowSummary, ListQuery, Page } from '@/common/model';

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
}
