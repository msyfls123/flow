import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { flowStub } from '@/server/flows';
import { apiError, currentUser, json } from '@/server/http';

export const prerender = false;

export const GET: APIRoute = async ({ locals, params }) => {
  const user = currentUser(locals);
  if (!user) return apiError(401, 'UNAUTHORIZED', '请先登录');

  const id = params.id;
  const runId = params.runId;
  if (!id || !runId) {
    return apiError(400, 'INVALID_ID', '缺少流程或运行 ID');
  }

  const run = await flowStub(env, id).getRun(user.id, runId);
  if (!run) return apiError(404, 'RUN_NOT_FOUND', '运行记录不存在');
  return json(run);
};
