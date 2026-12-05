import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import type { RunEventInput } from '@/common/run/types';
import { apiError, currentUser, json, readJson } from '@/server/http';
import { runStub } from '@/server/runs';

export const prerender = false;

export const POST: APIRoute = async ({ locals, params, request }) => {
  const user = currentUser(locals);
  if (!user) return apiError(401, 'UNAUTHORIZED', '请先登录');
  const id = params.id;
  if (!id) return apiError(400, 'INVALID_ID', '缺少运行 ID');

  const body = await readJson<RunEventInput>(request);
  if (!body?.type) return apiError(400, 'MISSING_TYPE', '缺少事件类型');
  if (
    body.payload !== undefined &&
    (typeof body.payload !== 'object' || body.payload === null)
  ) {
    return apiError(400, 'INVALID_PAYLOAD', 'payload 必须是对象');
  }

  const state = await runStub(env, id).getState(user.id).catch(() => null);
  if (!state) return apiError(404, 'RUN_NOT_FOUND', '运行不存在');

  const result = await runStub(env, id).sendEvent({
    type: body.type,
    payload: body.payload,
    eventId: body.eventId,
  });
  if (!result.ok) {
    return apiError(
      409,
      result.code,
      result.message,
      { state: result.state },
    );
  }
  return json(result.state);
};
