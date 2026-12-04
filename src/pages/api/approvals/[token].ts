import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { runStub } from '@/server/runs';

export const prerender = false;

function page(title: string, body: string, status = 200): Response {
  return new Response(
    `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
    <style>body{font-family:system-ui,sans-serif;background:#fafafa;margin:0;display:grid;min-height:100vh;place-items:center;color:#18181b}.card{background:#fff;border:1px solid #e4e4e7;border-radius:12px;padding:28px;max-width:420px;box-shadow:0 10px 30px rgba(0,0,0,.06)}h1{font-size:18px;margin:0 0 10px}p{font-size:14px;line-height:1.6;color:#52525b}button{border:0;border-radius:8px;background:#18181b;color:#fff;padding:10px 16px;font-size:14px;cursor:pointer}</style>
    </head><body><main class="card"><h1>${title}</h1>${body}</main></body></html>`,
    { status, headers: { 'content-type': 'text/html; charset=utf-8' } },
  );
}

function runIdFromToken(token: string): string | null {
  const parts = token.split('.');
  return parts.length === 3 && parts[0] ? parts[0] : null;
}

export const GET: APIRoute = ({ params }) => {
  const token = params.token ?? '';
  const runId = runIdFromToken(token);
  if (!runId) {
    return page('审批链接无效', '<p>链接格式不正确，请联系流程发起人重新发送。</p>', 400);
  }
  return page(
    '处理审批',
    `<p>点击下方按钮确认通过该审批。链接仅可使用一次。</p>
     <form method="post" action="/api/approvals/${encodeURIComponent(token)}">
       <button type="submit">确认通过</button>
     </form>`,
  );
};

export const POST: APIRoute = async ({ params }) => {
  const token = params.token ?? '';
  const runId = runIdFromToken(token);
  if (!runId) {
    return page('审批链接无效', '<p>链接格式不正确。</p>', 400);
  }
  const result = await runStub(env, runId).handleApproval(token).catch(
    () => ({ ok: false as const, code: 'RUN_NOT_FOUND', message: '运行不存在' }),
  );
  if (!result.ok) {
    return page(
      '审批未完成',
      `<p>${result.message}</p><p>该链接可能已使用或已过期。</p>`,
      result.code === 'RUN_NOT_FOUND' ? 404 : 410,
    );
  }
  return page(
    '审批已提交',
    `<p>当前状态：${result.state.status}</p><p>可以关闭此页面。</p>`,
  );
};
