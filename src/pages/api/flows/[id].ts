import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { sanitizeDocumentForStorage } from '@/common/model';
import { flowStub, saveOutcomeError } from '@/server/flows';
import {
  apiError,
  currentUser,
  documentSizeError,
  isFlowDocument,
  json,
  readJson,
} from '@/server/http';

export const prerender = false;

function expectedVersion(
  value: unknown,
  header: string | null,
): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof header === 'string') {
    const parsed = Number.parseInt(header.replace(/"/g, ''), 10);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

export const GET: APIRoute = async ({ locals, params }) => {
  const user = currentUser(locals);
  if (!user) return apiError(401, 'UNAUTHORIZED', '请先登录');

  const id = params.id;
  if (!id) return apiError(400, 'INVALID_ID', '缺少流程 ID');

  const doc = await flowStub(env, id).getDoc(user.id);
  if (!doc) return apiError(404, 'FLOW_NOT_FOUND', '流程不存在');
  return json(doc);
};

export const PUT: APIRoute = async ({ locals, params, request }) => {
  const user = currentUser(locals);
  if (!user) return apiError(401, 'UNAUTHORIZED', '请先登录');

  const id = params.id;
  if (!id) return apiError(400, 'INVALID_ID', '缺少流程 ID');

  const body = await readJson<{ doc?: unknown; expectedVersion?: unknown }>(
    request,
  );
  if (!body || !isFlowDocument(body.doc) || body.doc.id !== id) {
    return apiError(400, 'INVALID_DOCUMENT', '流程文档缺失或 ID 不匹配');
  }

  const expected = expectedVersion(
    body.expectedVersion,
    request.headers.get('if-match'),
  );
  if (expected === null) {
    return apiError(400, 'MISSING_VERSION', '缺少 expectedVersion');
  }

  const doc = sanitizeDocumentForStorage(body.doc);
  const sizeError = documentSizeError(doc);
  if (sizeError) return apiError(413, 'DOCUMENT_TOO_LARGE', sizeError);

  const outcome = await flowStub(env, id).saveDoc(
    doc,
    expected,
    user,
  );
  if (!outcome.ok) {
    return saveOutcomeError(outcome) ?? apiError(500, 'SAVE_FAILED', '保存失败');
  }
  return json(outcome.doc);
};

export const DELETE: APIRoute = async ({ locals, params }) => {
  const user = currentUser(locals);
  if (!user) return apiError(401, 'UNAUTHORIZED', '请先登录');

  const id = params.id;
  if (!id) return apiError(400, 'INVALID_ID', '缺少流程 ID');

  const outcome = await flowStub(env, id).delete(user.id);
  if (!outcome.ok) {
    return outcome.code === 'forbidden'
      ? apiError(403, 'FORBIDDEN', '无权访问该流程')
      : apiError(404, 'FLOW_NOT_FOUND', '流程不存在');
  }
  return json({ ok: true });
};
