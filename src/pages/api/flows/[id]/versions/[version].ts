import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { flowStub } from '@/server/flows';
import { apiError, currentUser, json } from '@/server/http';

export const prerender = false;

export const GET: APIRoute = async ({ locals, params }) => {
  const user = currentUser(locals);
  if (!user) return apiError(401, 'UNAUTHORIZED', '请先登录');

  const id = params.id;
  const version = Number.parseInt(params.version ?? '', 10);
  if (!id || !Number.isFinite(version)) {
    return apiError(400, 'INVALID_VERSION', '缺少流程 ID 或版本号');
  }

  const doc = await flowStub(env, id).getVersion(user.id, version);
  if (!doc) return apiError(404, 'VERSION_NOT_FOUND', '版本不存在');
  return json(doc);
};
