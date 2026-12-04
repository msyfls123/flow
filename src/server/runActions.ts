import type { ActionRegistry } from '@/core/actions';
import { defaultActionRegistry } from '@/core/actions';
import { renderTemplate } from '@/core/actions/builtin';
import type { ActionContext } from '@/core/actions';

interface CloudEnv {
  AI?: {
    run: (model: string, input: unknown) => Promise<unknown>;
  };
  EMAIL?: {
    send: (message: {
      to: string;
      from: string;
      subject: string;
      text?: string;
      html?: string;
    }) => Promise<{ messageId?: string } | undefined>;
  };
  EMAIL_FROM?: string;
  EMAIL_ALLOWED_RECIPIENTS?: string;
}

export interface EmailRouting {
  /** Sender address; must belong to a domain onboarded to Email Sending. */
  from: string;
  allowedRecipients: string[];
}

/**
 * Reads the email sender/recipient policy from Worker vars. The send_email
 * binding is usually restricted to verified destination addresses (or a fixed
 * `destination_address`), so the runtime forces recipients onto this list.
 */
export function resolveEmailRouting(env: Env): EmailRouting {
  const cloud = env as unknown as CloudEnv;
  const from = cloud.EMAIL_FROM?.trim() || 'flow@ebichu.cc';
  const allowedRecipients = (cloud.EMAIL_ALLOWED_RECIPIENTS ?? '')
    .split(/[,;\s]+/)
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  return { from, allowedRecipients };
}

/**
 * Returns the recipient to actually use. When an allowlist is configured, an
 * unlisted (or empty) recipient is redirected to the first allowed address so
 * free-plan verified destinations keep working; `redirectedFrom` records what
 * the node originally asked for.
 */
export function resolveRecipient(
  requested: string,
  allowedRecipients: string[],
): { to: string; redirectedFrom?: string } | null {
  const to = requested.trim();
  if (allowedRecipients.length === 0) return to ? { to } : null;
  if (to && allowedRecipients.includes(to.toLowerCase())) return { to };
  return { to: allowedRecipients[0]!, redirectedFrom: to || undefined };
}

const EMAIL_ERROR_HINTS: Record<string, string> = {
  E_SENDER_DOMAIN_NOT_CONFIGURED:
    '发送域名尚未启用 Email Sending。请到 Cloudflare Dashboard → Email Service → Domain configuration 启用发送域名，并把 EMAIL_FROM 设为该域名下的地址',
  E_SENDER_DOMAIN_NOT_AVAILABLE:
    '发送域名不可用（未启用、属于其他账号或未激活）。请检查 Email Service 的域名配置',
  E_SENDER_NOT_VERIFIED:
    '发送地址不在 send_email binding 的 allowed_sender_addresses 中',
  E_RECIPIENT_NOT_ALLOWED:
    '收件人未被允许。请把收件人改为已验证的 destination address，或调整 send_email binding',
  E_RECIPIENT_PLAN_RESTRICTED:
    '当前套餐只允许发送到已验证的 destination address',
  E_RATE_LIMIT_EXCEEDED: '邮件发送过于频繁，请稍后重试',
};

/** Turns a Cloudflare email error into an actionable message for the run log. */
export function describeEmailError(error: unknown, from: string): string {
  const message = error instanceof Error ? error.message : String(error);
  const code =
    error && typeof error === 'object' && 'code' in error
      ? String((error as { code?: unknown }).code)
      : undefined;
  return [
    `邮件发送失败（from=${from}）：${message}`,
    code ? `错误码 ${code}` : '',
    code ? (EMAIL_ERROR_HINTS[code] ?? '') : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

function cloneRegistry(): ActionRegistry {
  return new Map(defaultActionRegistry);
}

/**
 * Replaces the demo execute implementations for the actions that can run on
 * the server. The schemas and form metadata stay identical to the editor.
 */
export function createCloudActionRegistry(
  env: Env,
  meta: { runId: string; flowId: string; nodeId: string },
): ActionRegistry {
  const registry = cloneRegistry();
  const cloud = env as unknown as CloudEnv;

  const aiComplete = registry.get('ai.complete');
  if (aiComplete) {
    registry.set('ai.complete', {
      ...aiComplete,
      async execute(context: ActionContext<Record<string, unknown>>) {
        const ai = cloud.AI;
        if (!ai) return aiComplete.execute(context as never);
        const config = context.config;
        const prompt = renderTemplate(
          String(config.prompt ?? ''),
          context.vars,
        );
        const model =
          typeof config.model === 'string' && config.model
            ? config.model
            : '@cf/meta/llama-3.1-8b-instruct';
        const result = await ai.run(model, { prompt });
        const text =
          typeof result === 'string'
            ? result
            : ((result as { response?: unknown })?.response ?? JSON.stringify(result));
        return {
          value: {
            text,
            model,
            usage: (result as { usage?: unknown })?.usage,
          },
        };
      },
    });
  }

  const r2Put = registry.get('r2.putObject');
  if (r2Put) {
    registry.set('r2.putObject', {
      ...r2Put,
      async execute(context: ActionContext<Record<string, unknown>>) {
        const config = context.config;
        const rawKey = String(config.key ?? '');
        const runId = context.meta.runId || meta.runId;
        const nodeId = context.meta.nodeId || meta.nodeId;
        const key = rawKey.startsWith('runs/')
          ? rawKey
          : `runs/${runId}/${nodeId}/${rawKey || 'object'}`;
        const body = String(config.body ?? '');
        await env.FLOW_ASSETS.put(key, body, {
          httpMetadata: {
            contentType:
              typeof config.contentType === 'string'
                ? config.contentType
                : 'text/plain; charset=utf-8',
          },
        });
        return { value: { key, size: body.length } };
      },
    });
  }

  const r2Get = registry.get('r2.getObject');
  if (r2Get) {
    registry.set('r2.getObject', {
      ...r2Get,
      async execute(context: ActionContext<Record<string, unknown>>) {
        const key = String(context.config.key ?? '');
        const object = await env.FLOW_ASSETS.get(key);
        if (!object) {
          throw new Error(`R2 对象不存在：${key}`);
        }
        const text = await object.text();
        let body: unknown = text;
        try {
          body = JSON.parse(text);
        } catch {
          // Keep text.
        }
        return { value: { key, body, size: object.size } };
      },
    });
  }

  const emailSend = registry.get('email.send');
  if (emailSend) {
    registry.set('email.send', {
      ...emailSend,
      async execute(context: ActionContext<Record<string, unknown>>) {
        const config = context.config;
        const routing = resolveEmailRouting(env);
        const requested = renderTemplate(String(config.to ?? ''), context.vars);
        const recipient = resolveRecipient(requested, routing.allowedRecipients);
        if (!recipient) {
          throw new Error(
            '邮件收件人为空：请填写 to，或配置 EMAIL_ALLOWED_RECIPIENTS',
          );
        }
        const subject = renderTemplate(
          String(config.subject ?? 'flow 通知'),
          context.vars,
        );
        const text = renderTemplate(String(config.body ?? ''), context.vars);
        if (!cloud.EMAIL) {
          return {
            value: {
              ok: true,
              simulated: true,
              to: recipient.to,
              from: routing.from,
              redirectedFrom: recipient.redirectedFrom,
              subject,
            },
          };
        }
        try {
          const sent = await cloud.EMAIL.send({
            to: recipient.to,
            from: routing.from,
            subject,
            text,
          });
          return {
            value: {
              ok: true,
              to: recipient.to,
              from: routing.from,
              redirectedFrom: recipient.redirectedFrom,
              messageId: sent?.messageId,
            },
          };
        } catch (error) {
          throw new Error(describeEmailError(error, routing.from));
        }
      },
    });
  }

  return registry;
}
