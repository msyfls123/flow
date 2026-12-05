import type { FlowDocument } from '@/common/model';
import type { FlowUser } from './auth';

export const MAX_DOCUMENT_BYTES = 2_000_000;
export const MAX_NODES = 500;

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

export function apiError(
  status: number,
  code: string,
  message: string,
  details?: unknown,
): Response {
  return json({ error: { code, message, details } }, status);
}

export interface ApiErrorShape {
  code: string;
  message: string;
  details?: unknown;
}

export async function readJson<T>(request: Request): Promise<T | null> {
  try {
    return (await request.json()) as T;
  } catch {
    return null;
  }
}

export function isFlowDocument(value: unknown): value is FlowDocument {
  if (!value || typeof value !== 'object') return false;
  const doc = value as Partial<FlowDocument>;
  return (
    typeof doc.id === 'string' &&
    doc.id.length > 0 &&
    doc.schemaVersion === 1 &&
    Array.isArray(doc.nodes) &&
    Array.isArray(doc.edges) &&
    !!doc.meta &&
    typeof doc.meta === 'object' &&
    Array.isArray(doc.variables)
  );
}

export function documentSizeError(doc: FlowDocument): string | null {
  if (doc.nodes.length > MAX_NODES) {
    return `流程节点数超过上限（${MAX_NODES}）`;
  }
  if (JSON.stringify(doc).length > MAX_DOCUMENT_BYTES) {
    return '流程文档超过 2MB 上限，请拆分后重试';
  }
  return null;
}

export function currentUser(locals: App.Locals): FlowUser | null {
  return locals.user ?? null;
}

export function parseLimit(raw: string | null): number | undefined {
  if (!raw) return undefined;
  const value = Number.parseInt(raw, 10);
  return Number.isFinite(value) ? value : undefined;
}
