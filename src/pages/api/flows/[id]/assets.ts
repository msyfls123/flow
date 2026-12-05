import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { fileRefFromKey } from '@/server/assets';
import { getFlowOwner } from '@/server/d1';
import { apiError, currentUser, json } from '@/server/http';

export const prerender = false;

const MAX_ASSET_BYTES = 25 * 1024 * 1024;

function safeFilename(name: string): string {
  return name.replace(/[^\w.-]+/g, '_').slice(-120) || 'asset';
}

/** Lists flow-owned files under `flows/<flowId>/` for the R2 key picker. */
export const GET: APIRoute = async ({ locals, params }) => {
  const user = currentUser(locals);
  if (!user) return apiError(401, 'UNAUTHORIZED', '请先登录');

  const id = params.id;
  if (!id) return apiError(400, 'INVALID_ID', '缺少流程 ID');

  const owner = await getFlowOwner(env.EDITOR_DB, id);
  if (!owner) return apiError(404, 'FLOW_NOT_FOUND', '流程不存在');
  if (owner.id !== user.id) return apiError(403, 'FORBIDDEN', '无权访问该流程');

  const listed = await env.FLOW_ASSETS.list({ prefix: `flows/${id}/`, limit: 1000 });
  const files = listed.objects.map((object) =>
    fileRefFromKey(
      env,
      object.key,
      object.key.split('/').pop(),
      object.httpMetadata?.contentType,
      object.size,
    ),
  );

  return json({ files });
};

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
  const mime = file.type || 'application/octet-stream';
  await env.FLOW_ASSETS.put(key, file, {
    httpMetadata: { contentType: mime },
  });

  return json(fileRefFromKey(env, key, file.name, mime, file.size), 201);
};
