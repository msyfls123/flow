import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import {
  createFlowId,
  sanitizeDocumentForStorage,
  type FlowDocument,
} from '@/common/model';
import { flowStub, saveOutcomeError } from '@/server/flows';
import { apiError, currentUser, json } from '@/server/http';

export const prerender = false;

export const POST: APIRoute = async ({ locals, params }) => {
  const user = currentUser(locals);
  if (!user) return apiError(401, 'UNAUTHORIZED', '请先登录');

  const id = params.id;
  if (!id) return apiError(400, 'INVALID_ID', '缺少流程 ID');

  const source = await flowStub(env, id).getDoc(user.id);
  if (!source) return apiError(404, 'FLOW_NOT_FOUND', '流程不存在');

  const now = Date.now();
  const clone: FlowDocument = {
    ...sanitizeDocumentForStorage(source),
    id: createFlowId(),
    version: 0,
    meta: {
      ...source.meta,
      title: `${source.meta.title || '未命名流程'} 副本`,
      ownerId: user.id,
      createdAt: now,
      updatedAt: now,
    },
  };

  const outcome = await flowStub(env, clone.id).saveDoc(
    clone,
    0,
    user,
  );
  if (!outcome.ok) {
    return saveOutcomeError(outcome) ?? apiError(500, 'SAVE_FAILED', '复制失败');
  }
  return json(outcome.doc, 201);
};
