import type { ActionRegistry } from '@/core/actions';
import { defaultActionRegistry } from '@/core/actions';
import { renderTemplate } from '@/core/actions/builtin';
import type { ActionContext } from '@/core/actions';

interface CloudEnv extends Env {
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
    }) => Promise<unknown>;
  };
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
  const cloud = env as CloudEnv;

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
        const to = String(config.to ?? '');
        const subject = renderTemplate(
          String(config.subject ?? 'flow 通知'),
          context.vars,
        );
        const text = renderTemplate(String(config.body ?? ''), context.vars);
        if (!cloud.EMAIL) {
          return {
            value: { ok: true, simulated: true, to, subject },
          };
        }
        await cloud.EMAIL.send({
          to,
          from: 'flow@ebichu.cc',
          subject,
          text,
        });
        return { value: { ok: true, to, subject } };
      },
    });
  }

  return registry;
}
