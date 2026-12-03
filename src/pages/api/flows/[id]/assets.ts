import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { getFlowOwner } from '@/server/d1';
import { apiError, currentUser, json } from '@/server/http';

export const prerender = false;

const MAX_ASSET_BYTES = 25 * 1024 * 1024;

function safeFilename(name: string): string {
  return name.replace(/[^\w.-]+/g, '_').slice(-120) || 'asset';
}

export const POST: APIRoute = async ({ locals, params, request }) => {
  const user = currentUser(locals);
  if (!user) return apiError(401, 'UNAUTHORIZED', '请先登录');

  const id = params.id;
  if (!id) return apiError(400, 'INVALID_ID', '缺少流程 ID');

  const owner = await getFlowOwner(env.EDITOR_DB, id);
  if (!owner) return apiError(404, 'FLOW_NOT_FOUND', '流程不存在');
  if (owner.id !== user.id) return apiError(403, 'FORBIDDEN', '无权访问该流程');

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return apiError(400, 'INVALID_FORM', '请使用 multipart/form-data 上传');
  }

  const file = form.get('file');
  if (!(file instanceof File)) {
    return apiError(400, 'MISSING_FILE', '缺少 file 字段');
  }
  if (file.size > MAX_ASSET_BYTES) {
    return apiError(413, 'ASSET_TOO_LARGE', '单个资产不能超过 25MB');
  }

  const key = `flows/${id}/assets/${crypto.randomUUID()}-${safeFilename(file.name)}`;
  await env.FLOW_ASSETS.put(key, file);

  return json(
    {
      key,
      filename: file.name,
      mime: file.type || 'application/octet-stream',
      size: file.size,
    },
    201,
  );
};
