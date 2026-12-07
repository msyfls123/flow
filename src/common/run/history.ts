import type { ServerRunStatus } from './types';

/** Summary written into the owning FlowDO when a run starts or finishes. */
export interface RunIndexSummary {
  runId: string;
  flowId: string;
  flowVersion: number;
  ownerId: string;
  status: ServerRunStatus;
  outcome?: 'success' | 'failure';
  startedAt: number;
  finishedAt?: number;
  /** Node the run stopped at (end node, error node or last leaf). */
  endNodeId?: string;
  endNodeLabel?: string;
  error?: string;
  /** Sanitized final vars. Omitted when the payload exceeds the cap. */
  vars?: Record<string, unknown>;
  varsTruncated?: boolean;
}

/** Row returned by the history list (no vars payload). */
export interface RunIndexItem {
  runId: string;
  flowVersion: number;
  status: ServerRunStatus;
  outcome?: 'success' | 'failure';
  startedAt: number;
  finishedAt?: number;
  endNodeId?: string;
  endNodeLabel?: string;
  error?: string;
  varsTruncated?: boolean;
}

export interface RunIndexDetail extends RunIndexItem {
  vars?: Record<string, unknown>;
}

export interface RunIndexPage {
  items: RunIndexItem[];
  nextCursor?: string;
}

export interface RunIndexListInput {
  /** Opaque cursor from a previous page. */
  cursor?: string;
  limit?: number;
}
