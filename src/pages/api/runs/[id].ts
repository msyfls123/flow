import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { apiError, currentUser, json } from '@/server/http';
import { runStub } from '@/server/runs';

export const prerender = false;

export const GET: APIRoute = async ({ locals, params }) => {
  const user = currentUser(locals);
  if (!user) return apiError(401, 'UNAUTHORIZED', '请先登录');
  const id = params.id;
  if (!id) return apiError(400, 'INVALID_ID', '缺少运行 ID');
  try {
    return json(await runStub(env, id).getState(user.id));
  } catch (error) {
    const message = error instanceof Error ? error.message : '读取运行失败';
    if (message === 'forbidden') {
      return apiError(403, 'FORBIDDEN', '无权访问该运行');
    }
    if (message === 'run not found') {
      return apiError(404, 'RUN_NOT_FOUND', '运行不存在');
    }
    // Surface real failures instead of pretending the run does not exist.
    return apiError(500, 'RUN_READ_FAILED', message);
  }
};
