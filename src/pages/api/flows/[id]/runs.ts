import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { flowStub } from '@/server/flows';
import { apiError, currentUser, json, parseLimit } from '@/server/http';

export const prerender = false;

export const GET: APIRoute = async ({ locals, params, url }) => {
  const user = currentUser(locals);
  if (!user) return apiError(401, 'UNAUTHORIZED', '请先登录');

  const id = params.id;
  if (!id) return apiError(400, 'INVALID_ID', '缺少流程 ID');

  const cursor = url.searchParams.get('cursor') ?? undefined;
  const limit = parseLimit(url.searchParams.get('limit'));
  const page = await flowStub(env, id).listRuns(user.id, { cursor, limit });
  if (!page) return apiError(404, 'FLOW_NOT_FOUND', '流程不存在');
  return json(page);
};
