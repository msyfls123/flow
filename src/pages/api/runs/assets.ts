import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { getFlowOwner } from '@/server/d1';
import { apiError, currentUser } from '@/server/http';
import { runStub } from '@/server/runs';

export const prerender = false;

/**
 * Authenticated proxy for R2 objects. Used by the editor to preview images and
 * download files in local development, where the public `flow-assets` domain
 * does not serve objects written to the local miniflare R2 bucket.
 */
export const GET: APIRoute = async ({ locals, url }) => {
  const user = currentUser(locals);
  if (!user) return apiError(401, 'UNAUTHORIZED', '请先登录');

  const key = url.searchParams.get('key')?.trim();
  if (!key) return apiError(400, 'INVALID_KEY', '缺少文件 key');

  if (key.startsWith('flows/')) {
    const flowId = key.split('/')[1] ?? '';
    const owner = await getFlowOwner(env.EDITOR_DB, flowId);
    if (!owner) return apiError(404, 'FLOW_NOT_FOUND', '流程不存在');
    if (owner.id !== user.id) return apiError(403, 'FORBIDDEN', '无权访问该文件');
  } else if (key.startsWith('runs/')) {
    const runId = key.split('/')[1] ?? '';
    try {
      await runStub(env, runId).getState(user.id);
    } catch (error) {
      const message = error instanceof Error ? error.message : '读取运行失败';
      return message === 'forbidden'
        ? apiError(403, 'FORBIDDEN', '无权访问该文件')
        : apiError(404, 'RUN_NOT_FOUND', '运行不存在');
    }
  } else {
    return apiError(403, 'FORBIDDEN', '无权访问该文件');
  }

  const object = await env.FLOW_ASSETS.get(key);
  if (!object) return apiError(404, 'ASSET_NOT_FOUND', '文件不存在');

  return new Response(object.body, {
    headers: {
      'content-type':
        object.httpMetadata?.contentType ?? 'application/octet-stream',
      'cache-control': 'private, max-age=3600',
      'content-length': String(object.size),
      ...(url.searchParams.get('download')
        ? {
            'content-disposition': `attachment; filename="${encodeURIComponent(
              key.split('/').pop() || 'file',
            )}"`,
          }
        : {}),
    },
  });
};
