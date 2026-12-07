import type {
  ActionContext,
  ActionDefinition,
  ActionRegistry,
} from '@/common/actions';
import { defaultActionRegistry } from '@/common/actions';
import { renderTemplate, resolveTemplateValue } from '@/common/actions/builtin';
import { isTextMime, type FileRef } from '@/common/model';
import {
  fileRefFromKey,
  publicAssetUrl,
  readFileValue,
  resolveR2KeyFromValue,
  safeFilename,
} from './assets';
import { customCloudActions } from './customActions';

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
  HTTP_ALLOWED_HOSTS?: string;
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

export const HTTP_TIMEOUT_MS = 20_000;
/** Limit for text/JSON responses read into `vars`. */
export const HTTP_MAX_BYTES = 1024 * 1024;
/** Limit for binary responses persisted to R2. */
export const HTTP_MAX_FILE_BYTES = 10 * 1024 * 1024;

/** Blocks localhost, private ranges and cloud metadata endpoints. */
export function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  if (host.includes(':')) {
    return (
      host === '::1' ||
      host === '0:0:0:0:0:0:0:1' ||
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.startsWith('fe80')
    );
  }
  const parts = host.split('.');
  if (parts.length === 4 && parts.every((part) => /^\d{1,3}$/.test(part))) {
    const [a, b] = parts.map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    );
  }
  return false;
}

/** Supports exact hosts and `*.example.com` wildcards. */
export function matchesAllowedHost(hostname: string, rule: string): boolean {
  const host = hostname.toLowerCase();
  const pattern = rule.trim().toLowerCase();
  if (!pattern) return false;
  if (pattern.startsWith('*.')) {
    const suffix = pattern.slice(1);
    return host.endsWith(suffix) || host === pattern.slice(2);
  }
  return host === pattern;
}

function allowedHosts(env: Env): string[] {
  const raw = (env as unknown as CloudEnv).HTTP_ALLOWED_HOSTS ?? '';
  return raw
    .split(/[,;\s]+/)
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
}

async function readLimitedText(
  response: Response,
  maxBytes: number,
): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Error(`HTTP 响应超过 ${Math.round(maxBytes / 1024)} KB 限制`);
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

async function readLimitedBinary(
  response: Response,
  maxBytes: number,
): Promise<Uint8Array> {
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Error(`HTTP 文件超过 ${Math.round(maxBytes / 1024)} KB 限制`);
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

function templateMeta(context: ActionContext<unknown>): Record<string, unknown> {
  return { ...context.meta };
}

function filenameFromUrl(rawUrl: string, fallback: string): string {
  try {
    const segment = new URL(rawUrl).pathname.split('/').filter(Boolean).pop();
    return segment ? decodeURIComponent(segment) : fallback;
  } catch {
    return fallback;
  }
}

function cloneRegistry(): ActionRegistry {
  return new Map(defaultActionRegistry);
}

export interface CloudActionFactoryContext {
  definition: ActionDefinition<any>;
  env: Env;
  cloud: CloudEnv;
  meta: { runId: string; flowId: string; nodeId: string };
}

export type CloudActionFactory = (
  context: CloudActionFactoryContext,
) => ActionDefinition<any>;

function parseJsonObject(text: string): Record<string, unknown> | null {
  const cleaned = text.replace(/```(?:json)?/gi, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    const value = JSON.parse(cleaned.slice(start, end + 1));
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * One factory per async built-in action. `runActions.test.ts` asserts that
 * every async action in `builtinActions` appears here, so adding an action
 * without a Cloud implementation fails CI instead of silently running a mock.
 */
export const CLOUD_ACTION_FACTORIES: Record<string, CloudActionFactory> = {
  'ai.complete': ({ definition, cloud }) => ({
    ...definition,
    async execute(context: ActionContext<Record<string, unknown>>) {
      const ai = cloud.AI;
      if (!ai) return definition.execute(context as never);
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
          : ((result as { response?: unknown })?.response ??
            JSON.stringify(result));
      return {
        value: {
          text,
          model,
          usage: (result as { usage?: unknown })?.usage,
        },
      };
    },
  }),

  'ai.classify': ({ definition, cloud }) => ({
    ...definition,
    async execute(context: ActionContext<Record<string, unknown>>) {
      const ai = cloud.AI;
      if (!ai) return definition.execute(context as never);
      const config = context.config;
      const input = renderTemplate(String(config.input ?? ''), context.vars);
      const labels = Array.isArray(config.labels)
        ? config.labels.map((label) => String(label))
        : [];
      const model =
        typeof config.model === 'string' && config.model
          ? config.model
          : '@cf/meta/llama-3.1-8b-instruct';
      const prompt = [
        'Classify the text into one of the provided labels.',
        labels.length ? `Labels: ${labels.join(', ')}` : 'Choose a short label.',
        'Respond with JSON only: {"label": string, "score": number between 0 and 1}.',
        `Text: ${input}`,
      ].join('\n');
      const result = await ai.run(model, { prompt });
      const text =
        typeof result === 'string'
          ? result
          : ((result as { response?: unknown })?.response ??
            JSON.stringify(result));
      const parsed = parseJsonObject(String(text));
      return {
        value: {
          label:
            typeof parsed?.label === 'string'
              ? parsed.label
              : (labels[0] ?? 'unknown'),
          score: typeof parsed?.score === 'number' ? parsed.score : undefined,
          model,
          raw: text,
        },
      };
    },
  }),

  'r2.putObject': ({ definition, env, meta }) => ({
    ...definition,
    async execute(context: ActionContext<Record<string, unknown>>) {
      const config = context.config;
      const templateVars = templateMeta(context);
      const flowId = context.meta.flowId || meta.flowId;
      const nodeId = context.meta.nodeId || meta.nodeId;
      const rawKey = renderTemplate(String(config.key ?? ''), context.vars, templateVars).trim();
      // Flow-owned objects live under `flows/<flowId>/` so every run and node in
      // the same flow can share them. An explicit `flows/` key is used verbatim;
      // any other key is relative to the flow root; an empty key falls back to a
      // per-node path.
      const resolveKey = (fallback: string) => {
        if (rawKey.startsWith('flows/')) return rawKey;
        if (rawKey) return `flows/${flowId}/${rawKey}`;
        return `flows/${flowId}/${nodeId}/${fallback}`;
      };
      const contentType =
        typeof config.contentType === 'string' && config.contentType.trim()
          ? config.contentType.trim()
          : undefined;

      const source = String(config.source ?? '').trim();
      if (source) {
        const value = resolveTemplateValue(source, context.vars, templateVars);
        const file = await readFileValue(env, value);
        if (!file) {
          throw new Error(
            `无法从文件变量读取文件：${source}（请确认变量是文件类型且已上传）`,
          );
        }
        const key = resolveKey(safeFilename(file.filename));
        await env.FLOW_ASSETS.put(key, file.bytes, {
          httpMetadata: { contentType: contentType ?? file.mime },
        });
        return {
          value: fileRefFromKey(
            env,
            key,
            file.filename,
            contentType ?? file.mime,
            file.size,
          ),
        };
      }

      const key = resolveKey('object');
      const body = renderTemplate(String(config.body ?? ''), context.vars, templateVars);
      const mime = contentType ?? 'text/plain; charset=utf-8';
      await env.FLOW_ASSETS.put(key, body, { httpMetadata: { contentType: mime } });
      return {
        value: fileRefFromKey(
          env,
          key,
          key.split('/').pop() || 'object',
          mime,
          new TextEncoder().encode(body).byteLength,
        ),
      };
    },
  }),

  'r2.getObject': ({ definition, env }) => ({
    ...definition,
    async execute(context: ActionContext<Record<string, unknown>>) {
      const config = context.config;
      const templateVars = templateMeta(context);
      const source = String(config.source ?? '').trim();

      let key = '';
      let file = null as Awaited<ReturnType<typeof readFileValue>>;
      if (source) {
        const value = resolveTemplateValue(source, context.vars, templateVars);
        key = resolveR2KeyFromValue(env, value) ?? '';
        file = await readFileValue(env, value);
      } else {
        key = renderTemplate(String(config.key ?? ''), context.vars, templateVars).trim();
        if (!key) throw new Error('R2 对象 Key 为空');
        file = await readFileValue(env, key);
      }
      if (!file) {
        throw new Error(`R2 对象不存在：${key || source}`);
      }

      const filename = config.filename
        ? renderTemplate(String(config.filename), context.vars, templateVars).trim()
        : file.filename;
      const ref = fileRefFromKey(env, key, filename, file.mime, file.size);
      const value: Record<string, unknown> = {
        key: ref.key,
        filename,
        mime: file.mime,
        size: file.size,
        url: ref.url,
        file: ref,
      };
      if (isTextMime(file.mime)) {
        const text = new TextDecoder().decode(file.bytes);
        value.body = text;
        try {
          value.json = JSON.parse(text);
        } catch {
          // Not JSON; keep text body.
        }
      }
      return { value };
    },
  }),

  'email.send': ({ definition, env, cloud }) => ({
    ...definition,
    async execute(context: ActionContext<Record<string, unknown>>) {
      const config = context.config;
      const templateVars = templateMeta(context);
      const routing = resolveEmailRouting(env);
      const requested = renderTemplate(
        String(config.to ?? ''),
        context.vars,
        templateVars,
      );
      const recipient = resolveRecipient(requested, routing.allowedRecipients);
      if (!recipient) {
        throw new Error(
          '邮件收件人为空：请填写 to，或配置 EMAIL_ALLOWED_RECIPIENTS',
        );
      }
      const subject = renderTemplate(
        String(config.subject ?? 'flow 通知'),
        context.vars,
        templateVars,
      );
      const text = renderTemplate(String(config.body ?? ''), context.vars, templateVars);

      // Resolve named images to public URLs so `{{ images.name }}` works in
      // HTML without leaking R2 keys into the email body.
      const imageUrls: Record<string, string> = {};
      if (
        config.images &&
        typeof config.images === 'object' &&
        !Array.isArray(config.images)
      ) {
        for (const [name, raw] of Object.entries(
          config.images as Record<string, unknown>,
        )) {
          const value = resolveTemplateValue(
            String(raw ?? ''),
            context.vars,
            templateVars,
          );
          if (typeof value === 'string' && /^https?:\/\//i.test(value.trim())) {
            // Already a public (R2 or external) URL; use it as-is.
            imageUrls[name] = value.trim();
            continue;
          }
          const key = resolveR2KeyFromValue(env, value);
          if (key) imageUrls[name] = publicAssetUrl(env, key);
        }
      }
      let htmlTemplate = String(config.html ?? '');
      htmlTemplate = htmlTemplate.replace(
        /\{\{\s*images\.([\w.-]+)\s*\}\}/g,
        (_match, name: string) => imageUrls[name] ?? '',
      );
      const html = htmlTemplate
        ? renderTemplate(htmlTemplate, context.vars, templateVars)
        : '';

      if (!cloud.EMAIL) {
        return {
          value: {
            ok: true,
            simulated: true,
            to: recipient.to,
            from: routing.from,
            redirectedFrom: recipient.redirectedFrom,
            subject,
            images: Object.keys(imageUrls),
          },
        };
      }
      try {
        const sent = await cloud.EMAIL.send({
          to: recipient.to,
          from: routing.from,
          subject,
          text,
          ...(html ? { html } : {}),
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
  }),

  'http.request': ({ definition, env, meta }) => ({
    ...definition,
    async execute(context: ActionContext<Record<string, unknown>>) {
      const config = context.config;
      const templateVars = templateMeta(context);
      const rawUrl = renderTemplate(
        String(config.url ?? ''),
        context.vars,
        templateVars,
      ).trim();
      if (!rawUrl) throw new Error('HTTP URL 为空');
      let url: URL;
      try {
        url = new URL(rawUrl);
      } catch {
        throw new Error(`HTTP URL 不合法：${rawUrl}`);
      }
      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw new Error(`不支持的协议：${url.protocol}`);
      }
      if (url.username || url.password) {
        throw new Error('URL 不能包含用户名或密码');
      }
      const host = url.hostname.toLowerCase();
      if (isPrivateHost(host)) {
        throw new Error(`禁止访问私有或本机地址：${host}`);
      }
      const allowlist = allowedHosts(env);
      if (
        allowlist.length > 0 &&
        !allowlist.some((rule) => matchesAllowedHost(host, rule))
      ) {
        throw new Error(`域名 ${host} 不在 HTTP_ALLOWED_HOSTS 白名单中`);
      }

      const method = String(config.method ?? 'GET').toUpperCase();
      const headers = new Headers();
      if (
        config.headers &&
        typeof config.headers === 'object' &&
        !Array.isArray(config.headers)
      ) {
        for (const [name, value] of Object.entries(
          config.headers as Record<string, unknown>,
        )) {
          const headerName = name.trim();
          if (!headerName) continue;
          try {
            headers.set(
              headerName,
              renderTemplate(String(value ?? ''), context.vars, templateVars),
            );
          } catch {
            throw new Error(`Header 名称不合法：${headerName}`);
          }
        }
      }

      let body: string | undefined;
      if (
        method !== 'GET' &&
        method !== 'HEAD' &&
        config.body != null &&
        String(config.body) !== ''
      ) {
        body = renderTemplate(String(config.body), context.vars, templateVars);
        if (!headers.has('content-type')) {
          try {
            JSON.parse(body);
            headers.set('content-type', 'application/json');
          } catch {
            headers.set('content-type', 'text/plain; charset=utf-8');
          }
        }
      }

      const controller = new AbortController();
      const abortFromRun = () => controller.abort();
      if (context.signal.aborted) controller.abort();
      else context.signal.addEventListener('abort', abortFromRun, { once: true });
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, HTTP_TIMEOUT_MS);

      try {
        const response = await fetch(url.toString(), {
          method,
          headers,
          body,
          // Do not follow redirects: a 3xx could point at a private host.
          redirect: 'manual',
          signal: controller.signal,
        });
        const responseHeaders: Record<string, string> = {};
        response.headers.forEach((value, key) => {
          responseHeaders[key] = value;
        });
        const location = response.headers.get('location') ?? undefined;
        const contentType = response.headers.get('content-type') ?? '';
        const responseType = String(config.responseType ?? 'auto');
        const wantsFile =
          responseType === 'file' ||
          (responseType === 'auto' && !isTextMime(contentType));

        if (wantsFile) {
          const bytes = await readLimitedBinary(response, HTTP_MAX_FILE_BYTES);
          const filename = filenameFromUrl(url.toString(), 'download');
          const mime = contentType || 'application/octet-stream';

          if (config.persist === true) {
            const flowId = context.meta.flowId || meta.flowId;
            const nodeId = context.meta.nodeId || meta.nodeId;
            const rawKey = renderTemplate(
              String(config.key ?? ''),
              context.vars,
              templateVars,
            ).trim();
            const key = rawKey.startsWith('flows/')
              ? rawKey
              : rawKey
                ? `flows/${flowId}/${rawKey}`
                : `flows/${flowId}/${nodeId}/${safeFilename(filename)}`;
            await env.FLOW_ASSETS.put(key, bytes, {
              httpMetadata: { contentType: mime },
            });
            return {
              value: {
                ok: response.ok,
                status: response.status,
                statusText: response.statusText,
                headers: responseHeaders,
                location,
                key,
                file: fileRefFromKey(
                  env,
                  key,
                  filename,
                  mime,
                  bytes.byteLength,
                ),
              },
            };
          }

          // Not persisted: keep the original File in memory so downstream
          // actions can read it. It is lost if the Durable Object restarts.
          const file: FileRef = {
            kind: 'file',
            filename,
            mime,
            size: bytes.byteLength,
            transient: true,
            file: new File([bytes.slice()], filename, { type: mime }),
          };
          return {
            value: {
              ok: response.ok,
              status: response.status,
              statusText: response.statusText,
              headers: responseHeaders,
              location,
              file,
            },
          };
        }

        const text = await readLimitedText(response, HTTP_MAX_BYTES);
        let parsed: unknown = text;
        if (!text) {
          parsed = null;
        } else {
          try {
            parsed = JSON.parse(text);
          } catch {
            // Keep plain text.
          }
        }
        return {
          value: {
            ok: response.ok,
            status: response.status,
            statusText: response.statusText,
            headers: responseHeaders,
            body: parsed,
            location,
          },
        };
      } catch (error) {
        if (context.signal.aborted) throw new Error('HTTP 请求已取消');
        if (timedOut) {
          throw new Error(`HTTP 请求超时（${HTTP_TIMEOUT_MS / 1000}s）`);
        }
        throw error instanceof Error ? error : new Error('HTTP 请求失败');
      } finally {
        clearTimeout(timer);
        context.signal.removeEventListener('abort', abortFromRun);
      }
    },
  }),
};

/** Async actions that must be covered by a Cloud factory. */
export const cloudActionTypes = Object.keys(CLOUD_ACTION_FACTORIES);

/** Sync/pure actions whose built-in implementation is runtime-agnostic. */
export const CLOUD_PASSTHROUGH_ACTIONS = new Set([
  'data.set',
  'data.template',
  'data.validate',
]);

/**
 * Builds the Cloud registry from the shared definitions plus per-action cloud
 * factories. Any async action without a factory is marked demo-only instead of
 * silently falling back to its mock implementation on the server.
 */
export function createCloudActionRegistry(
  env: Env,
  meta: { runId: string; flowId: string; nodeId: string },
): ActionRegistry {
  const registry = cloneRegistry();
  const cloud = env as unknown as CloudEnv;
  const factories: Record<string, CloudActionFactory> = {
    ...CLOUD_ACTION_FACTORIES,
    ...customCloudActions,
  };

  for (const [type, definition] of [...registry.entries()]) {
    const factory = factories[type];
    if (factory) {
      registry.set(type, factory({ definition, env, cloud, meta }));
      continue;
    }
    if (definition.sync || CLOUD_PASSTHROUGH_ACTIONS.has(type)) continue;
    registry.set(type, {
      ...definition,
      availability: 'demo',
      async execute() {
        throw new Error(
          `动作 "${type}" 没有 Cloud 实现；请在 src/server/customActions.ts 注册`,
        );
      },
    });
  }

  return registry;
}
