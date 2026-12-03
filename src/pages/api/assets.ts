import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { getFlowOwner } from '@/server/d1';
import { apiError, currentUser } from '@/server/http';

export const prerender = false;

export const GET: APIRoute = async ({ locals, url }) => {
  const user = currentUser(locals);
  if (!user) return apiError(401, 'UNAUTHORIZED', '请先登录');

  const key = url.searchParams.get('key');
  if (!key || !key.startsWith('flows/')) {
    return apiError(400, 'INVALID_KEY', '缺少合法的资产 key');
  }

  const flowId = key.split('/')[1];
  const owner = await getFlowOwner(env.EDITOR_DB, flowId ?? '');
  if (!owner) return apiError(404, 'FLOW_NOT_FOUND', '流程不存在');
  if (owner.id !== user.id) return apiError(403, 'FORBIDDEN', '无权访问该资产');

  const object = await env.FLOW_ASSETS.get(key);
  if (!object) return apiError(404, 'ASSET_NOT_FOUND', '资产不存在');

  return new Response(object.body, {
    headers: {
      'content-type':
        object.httpMetadata?.contentType ?? 'application/octet-stream',
      'cache-control': 'private, max-age=3600',
      'content-length': String(object.size),
    },
  });
};
