import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import type { FlowDocument } from '@/common/model';
import { flowStub } from '@/server/flows';
import {
  apiError,
  currentUser,
  documentSizeError,
  isFlowDocument,
  json,
  readJson,
} from '@/server/http';
import { runStub } from '@/server/runs';

export const prerender = false;

export const POST: APIRoute = async ({ locals, request, url }) => {
  const user = currentUser(locals);
  if (!user) return apiError(401, 'UNAUTHORIZED', '请先登录');

  const body = await readJson<{
    flowId?: string;
    vars?: Record<string, unknown>;
    doc?: unknown;
    baseVersion?: number;
  }>(request);
  if (!body?.flowId) return apiError(400, 'MISSING_FLOW_ID', '缺少 flowId');
  if (body.vars !== undefined && (typeof body.vars !== 'object' || body.vars === null)) {
    return apiError(400, 'INVALID_VARS', 'vars 必须是对象');
  }

  // The flow index is the ownership check; the run may use the document that
  // the editor sent so unsaved edits still run against what the user sees.
  const stored = await flowStub(env, body.flowId).getDoc(user.id);
  if (!stored) return apiError(404, 'FLOW_NOT_FOUND', '流程不存在');

  let doc: FlowDocument = stored;
  if (body.doc !== undefined) {
    if (!isFlowDocument(body.doc)) {
      return apiError(400, 'INVALID_DOCUMENT', '流程文档格式不正确');
    }
    if (body.doc.id !== body.flowId) {
      return apiError(400, 'INVALID_DOCUMENT', '流程文档 ID 与 flowId 不一致');
    }
    const sizeError = documentSizeError(body.doc);
    if (sizeError) return apiError(413, 'DOCUMENT_TOO_LARGE', sizeError);
    doc = body.doc;
  }

  const flowVersion =
    typeof body.baseVersion === 'number' ? body.baseVersion : doc.version;

  const runId = `run_${crypto.randomUUID()}`;
  try {
    const state = await runStub(env, runId).start({
      runId,
      flowId: doc.id,
      flowVersion,
      ownerId: user.id,
      doc,
      vars: body.vars ?? {},
      origin: url.origin,
    });
    return json(state, 201);
  } catch (error) {
    return apiError(
      500,
      'RUN_START_FAILED',
      error instanceof Error ? error.message : '启动运行失败',
    );
  }
};
