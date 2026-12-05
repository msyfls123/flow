import type { FlowDocument } from '@/common/model';

export type ServerRunStatus =
  | 'pending'
  | 'running'
  | 'waiting'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'timed_out';

export type RunEventKind =
  | 'state'
  | 'event'
  | 'status'
  | 'approval'
  | 'error';

export interface RunEventView {
  seq: number;
  type: RunEventKind;
  nodeId?: string;
  text: string;
  payload?: unknown;
  at: number;
}

export interface RunWaitingEvent {
  name: string;
  label?: string;
  nodeId: string;
}

export interface RunApprovalLink {
  nodeId: string;
  eventName: string;
  label?: string;
  url: string;
  expiresAt: number;
}

/** Read-only projection returned by RunDO and the run APIs. */
export interface RunStateView {
  id: string;
  flowId: string;
  flowVersion: number;
  status: ServerRunStatus;
  value: unknown;
  vars: Record<string, unknown>;
  currentNodeIds: string[];
  visited: string[];
  waitingEvents: RunWaitingEvent[];
  outcome?: 'success' | 'failure';
  errorNodeId?: string;
  error?: { code: string; message: string };
  startedAt: number;
  finishedAt?: number;
  events: RunEventView[];
  approvals: RunApprovalLink[];
}

export interface RunStartInput {
  runId: string;
  flowId: string;
  flowVersion: number;
  ownerId: string;
  doc: FlowDocument;
  vars: Record<string, unknown>;
  origin: string;
}

export interface RunEventInput {
  type: string;
  payload?: Record<string, unknown>;
  eventId?: string;
}
