import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { flowStub, saveOutcomeError } from '@/server/flows';
import { apiError, currentUser, json } from '@/server/http';

export const prerender = false;

export const POST: APIRoute = async ({ locals, params }) => {
  const user = currentUser(locals);
  if (!user) return apiError(401, 'UNAUTHORIZED', '请先登录');

  const id = params.id;
  const version = Number.parseInt(params.version ?? '', 10);
  if (!id || !Number.isFinite(version)) {
    return apiError(400, 'INVALID_VERSION', '缺少流程 ID 或版本号');
  }

  const outcome = await flowStub(env, id).restoreVersion(
    version,
    user,
  );
  if (!outcome.ok) {
    return saveOutcomeError(outcome) ?? apiError(500, 'RESTORE_FAILED', '恢复版本失败');
  }
  return json(outcome.doc);
};
