import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { sanitizeDocumentForStorage } from '@/common/model';
import { listFlowIndexes } from '@/server/d1';
import { flowStub, saveOutcomeError } from '@/server/flows';
import {
  apiError,
  currentUser,
  documentSizeError,
  isFlowDocument,
  json,
  parseLimit,
  readJson,
} from '@/server/http';

export const prerender = false;

export const GET: APIRoute = async ({ locals, url }) => {
  const user = currentUser(locals);
  if (!user) return apiError(401, 'UNAUTHORIZED', '请先登录');

  const page = await listFlowIndexes(env.EDITOR_DB, user.id, {
    query: url.searchParams.get('query')?.trim() || undefined,
    tag: url.searchParams.get('tag')?.trim() || undefined,
    cursor: url.searchParams.get('cursor') || undefined,
    limit: parseLimit(url.searchParams.get('limit')),
  });
  return json(page);
};

export const POST: APIRoute = async ({ request, locals }) => {
  const user = currentUser(locals);
  if (!user) return apiError(401, 'UNAUTHORIZED', '请先登录');

  const body = await readJson<{ doc?: unknown }>(request);
  if (!body || !isFlowDocument(body.doc)) {
    return apiError(400, 'INVALID_DOCUMENT', '请求体缺少合法的流程文档');
  }

  const doc = sanitizeDocumentForStorage(body.doc);
  const sizeError = documentSizeError(doc);
  if (sizeError) return apiError(413, 'DOCUMENT_TOO_LARGE', sizeError);

  const outcome = await flowStub(env, doc.id).saveDoc(
    doc,
    0,
    user,
  );
  if (!outcome.ok) {
    return saveOutcomeError(outcome) ?? apiError(500, 'SAVE_FAILED', '保存失败');
  }

  return json(outcome.doc, 201);
};
