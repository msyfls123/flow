import { z } from 'zod';
import { evaluateExpression } from '@/common/expression';
import { isFileRef, isTextMime, type FileRef } from '@/common/model';
import type {
  ActionDefinition,
  ActionField,
  ActionMeta,
  ActionOutput,
} from './types';

const demoExtras = {
  demoError: z.string().optional(),
  demoLatencyMs: z.number().nonnegative().optional(),
};

const demoFields: ActionField[] = [
  {
    key: 'demoLatencyMs',
    label: 'Demo 延迟 (ms)',
    type: 'number',
    description: '仅 Demo 模式生效',
  },
  {
    key: 'demoError',
    label: 'Demo 错误',
    type: 'text',
    placeholder: '填写后本次动作失败',
    description: '仅 Demo 模式生效',
  },
];

function withDemo<T extends z.ZodRawShape>(schema: z.ZodObject<T>) {
  return schema.extend(demoExtras);
}

export function renderTemplate(
  template: string,
  vars: Record<string, unknown>,
  meta: Record<string, unknown> = {},
): string {
  return template.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_, expression: string) => {
    try {
      const value = evaluateExpression(expression.trim(), {
        vars,
        meta,
      });
      return value == null ? '' : String(value);
    } catch {
      return '';
    }
  });
}

/**
 * Resolves a config field that may be a full template or a raw variable path
 * (`vars.file`). Unlike `renderTemplate`, this preserves objects so callers can
 * read a `FileRef` instead of `[object Object]`.
 */
export function resolveTemplateValue(
  template: string,
  vars: Record<string, unknown>,
  meta: Record<string, unknown> = {},
): unknown {
  const trimmed = template.trim();
  const match = /^\{\{\s*([^}]+?)\s*\}\}$/.exec(trimmed);
  const expression =
    match?.[1] ?? (/^(vars|meta)\./.test(trimmed) ? trimmed : null);
  if (!expression) return renderTemplate(template, vars, meta);
  try {
    return evaluateExpression(expression, { vars, meta });
  } catch {
    return renderTemplate(template, vars, meta);
  }
}

/**
 * In-browser R2 mock used by Demo mode. Objects live in memory for the current
 * page session; `FileRef.dataUrl` keeps previews working without a backend.
 */
interface DemoR2Record {
  key: string;
  filename: string;
  mime: string;
  size: number;
  dataUrl: string;
  text?: string;
}

const demoR2Store = new Map<string, DemoR2Record>();

function demoR2Key(
  rawKey: string,
  meta: ActionMeta,
  fallback: string,
): string {
  if (rawKey.startsWith('flows/')) return rawKey;
  if (rawKey) return `flows/${meta.flowId || 'local'}/${rawKey}`;
  return `flows/${meta.flowId || 'local'}/${meta.nodeId || 'node'}/${fallback}`;
}

function textDataUrl(mime: string, text: string): string {
  return `data:${mime},${encodeURIComponent(text)}`;
}

function dataUrlSize(url: string): number {
  const match = /^data:([^;,]*)(;base64)?,([\s\S]*)$/.exec(url);
  if (!match) return 0;
  const payload = match[3] ?? '';
  if (match[2]) {
    const padding = payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0;
    return Math.max(0, Math.floor((payload.length * 3) / 4) - padding);
  }
  try {
    return new TextEncoder().encode(decodeURIComponent(payload)).byteLength;
  } catch {
    return payload.length;
  }
}

function decodeBase64Text(payload: string): string | undefined {
  if (typeof atob !== 'function') return undefined;
  try {
    const binary = atob(payload);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return new TextDecoder().decode(bytes);
  } catch {
    return undefined;
  }
}

function demoRecordFromDataUrl(
  dataUrl: string,
  base: Partial<DemoR2Record> = {},
): DemoR2Record {
  const match = /^data:([^;,]*)(;base64)?,([\s\S]*)$/.exec(dataUrl);
  const mime = match?.[1] || base.mime || 'application/octet-stream';
  const payload = match?.[3] ?? '';
  const text = !match
    ? base.text
    : match[2]
      ? isTextMime(mime)
        ? decodeBase64Text(payload)
        : undefined
      : decodeURIComponent(payload);
  return {
    key: base.key ?? '',
    filename: base.filename ?? 'file',
    mime,
    size: base.size ?? dataUrlSize(dataUrl),
    dataUrl,
    ...(text !== undefined ? { text } : {}),
  };
}

function demoReadFile(value: unknown): DemoR2Record | null {
  if (isFileRef(value)) {
    if (value.dataUrl) {
      return demoRecordFromDataUrl(value.dataUrl, {
        key: value.key ?? '',
        filename: value.filename,
        mime: value.mime,
        size: value.size,
      });
    }
    if (value.key) return demoR2Store.get(value.key) ?? null;
    return null;
  }
  if (typeof value === 'string') {
    if (value.startsWith('data:')) return demoRecordFromDataUrl(value);
    return demoR2Store.get(value) ?? null;
  }
  if (value && typeof value === 'object') {
    const item = value as Record<string, unknown>;
    if (typeof item.key === 'string') {
      return demoR2Store.get(item.key) ?? null;
    }
  }
  return null;
}

function demoFileRef(record: DemoR2Record): FileRef {
  return {
    kind: 'file',
    key: record.key,
    filename: record.filename,
    mime: record.mime,
    size: record.size,
    dataUrl: record.dataUrl,
  };
}

function demoGetValue(
  record: DemoR2Record,
  filename?: string,
): Record<string, unknown> {
  const name = filename?.trim() || record.filename;
  const file = { ...demoFileRef(record), filename: name };
  const value: Record<string, unknown> = {
    key: record.key,
    filename: name,
    mime: record.mime,
    size: record.size,
    file,
  };
  if (isTextMime(record.mime) && record.text !== undefined) {
    value.body = record.text;
    try {
      value.json = JSON.parse(record.text);
    } catch {
      // Not JSON.
    }
  }
  return value;
}

export const builtinActions: ActionDefinition<any>[] = [
  {
    type: 'ai.complete',
    label: 'AI 文本生成',
    category: 'ai',
    availability: 'both',
    timeoutMs: 120_000,
    schema: withDemo(
      z.object({
        prompt: z.string().default(''),
        model: z.string().optional(),
        demoOutput: z.string().optional(),
      }),
    ),
    fields: [
      {
        key: 'prompt',
        label: 'Prompt',
        type: 'textarea',
        placeholder: '支持 {{ vars.topic }} 模板',
      },
      {
        key: 'model',
        label: '模型',
        type: 'text',
        placeholder: '留空使用默认模型',
      },
      ...demoFields,
    ],
    async execute({ config, vars }) {
      const prompt = renderTemplate(config.prompt ?? '', vars);
      const text = config.demoOutput ?? `示例补全：${prompt}`;
      return {
        value: {
          text,
          model: config.model ?? 'demo-model',
          usage: { promptTokens: 0, completionTokens: 0 },
        },
      };
    },
  },
  {
    type: 'ai.classify',
    label: 'AI 分类',
    category: 'ai',
    availability: 'both',
    timeoutMs: 120_000,
    schema: withDemo(
      z.object({
        input: z.string().default(''),
        labels: z.array(z.string()).optional(),
        model: z.string().optional(),
        demoLabel: z.string().optional(),
        demoScore: z.number().optional(),
      }),
    ),
    fields: [
      { key: 'input', label: '输入', type: 'textarea' },
      {
        key: 'labels',
        label: '候选标签',
        type: 'tags',
        placeholder: '用逗号分隔，例如：正向,负向',
      },
      {
        key: 'model',
        label: '模型',
        type: 'text',
        placeholder: '留空使用默认模型',
      },
      { key: 'demoLabel', label: 'Demo 标签', type: 'text' },
      { key: 'demoScore', label: 'Demo 分数', type: 'number' },
      ...demoFields,
    ],
    async execute({ config }) {
      return {
        value: {
          label: config.demoLabel ?? config.labels?.[0] ?? 'example',
          score: config.demoScore ?? 0.92,
        },
      };
    },
  },
  {
    type: 'r2.putObject',
    label: 'R2 写入对象',
    category: 'storage',
    availability: 'both',
    schema: withDemo(
      z.object({
        key: z.string().default(''),
        source: z.string().optional(),
        body: z.string().optional(),
        contentType: z.string().optional(),
      }),
    ),
    fields: [
      {
        key: 'key',
        label: '对象 Key',
        type: 'text',
        placeholder: 'flows/{{ meta.flowId }}/out.json',
        description: '相对 key 会存入 flows/<flowId>/，留空则按节点自动命名',
      },
      {
        key: 'source',
        label: '文件变量',
        type: 'text',
        placeholder: '例如 vars.attachment 或 {{ vars.response.file }}',
        description: '留空则写入下面的文本内容',
        group: 'file',
        groupLabel: '文件变量',
      },
      {
        key: 'body',
        label: '文本内容',
        type: 'textarea',
        description: '支持 {{ vars.x }} 模板',
        group: 'content',
        groupLabel: '文件内容',
      },
      { key: 'contentType', label: 'Content-Type', type: 'text' },
      ...demoFields,
    ],
    async execute({ config, vars, meta }) {
      const rawKey = renderTemplate(
        config.key ?? '',
        vars,
        { ...meta },
      ).trim();
      const contentType =
        typeof config.contentType === 'string' && config.contentType.trim()
          ? config.contentType.trim()
          : undefined;
      const source = String(config.source ?? '').trim();

      if (source) {
        const value = resolveTemplateValue(source, vars, { ...meta });
        const file = demoReadFile(value);
        if (!file) {
          throw new Error(
            `无法从文件变量读取文件：${source}（Demo 模式请先在运行变量里选择文件）`,
          );
        }
        const key = demoR2Key(rawKey, meta, file.filename);
        const mime = contentType ?? file.mime;
        const record: DemoR2Record = { ...file, key, mime };
        demoR2Store.set(key, record);
        return { value: demoFileRef(record) };
      }

      const body = renderTemplate(config.body ?? '', vars, { ...meta });
      const mime = contentType ?? 'text/plain; charset=utf-8';
      const key = demoR2Key(rawKey, meta, 'object');
      const record: DemoR2Record = {
        key,
        filename: key.split('/').pop() || 'object',
        mime,
        size: new TextEncoder().encode(body).byteLength,
        dataUrl: textDataUrl(mime, body),
        text: body,
      };
      demoR2Store.set(key, record);
      return { value: demoFileRef(record) };
    },
  },
  {
    type: 'r2.getObject',
    label: 'R2 读取对象',
    category: 'storage',
    availability: 'both',
    schema: withDemo(
      z.object({
        key: z.string().default(''),
        source: z.string().optional(),
        filename: z.string().optional(),
        demoBody: z.unknown().optional(),
      }),
    ),
    fields: [
      {
        key: 'key',
        label: '对象 Key',
        type: 'r2-key',
        placeholder: 'flows/<flowId>/...',
        description: '可手动填写、从流程文件选择，或使用 {{ vars.x }} 模板',
        group: 'key',
        groupLabel: '对象 Key',
      },
      {
        key: 'source',
        label: '或从变量读取',
        type: 'text',
        placeholder: '例如 vars.file 或 {{ vars.response.file }}',
        group: 'variable',
        groupLabel: '从变量读取',
      },
      { key: 'filename', label: '文件名（可选）', type: 'text' },
      { key: 'demoBody', label: 'Demo 内容', type: 'text' },
      ...demoFields,
    ],
    async execute({ config, vars, meta }) {
      const source = String(config.source ?? '').trim();
      let key = '';
      if (source) {
        const value = resolveTemplateValue(source, vars, { ...meta });
        const file = demoReadFile(value);
        if (file) {
          const fileKey = file.key || demoR2Key('', meta, file.filename);
          const record = file.key === fileKey ? file : { ...file, key: fileKey };
          return {
            value: demoGetValue(
              record,
              config.filename ? renderTemplate(config.filename, vars, { ...meta }) : undefined,
            ),
          };
        }
        key = typeof value === 'string' ? value : '';
      } else {
        key = renderTemplate(config.key ?? '', vars, { ...meta }).trim();
      }

      const record = key ? demoR2Store.get(key) : undefined;
      if (!record) {
        if (config.demoBody !== undefined) {
          return { value: { key, body: config.demoBody } };
        }
        throw new Error(`R2 对象不存在：${key || source}`);
      }
      return {
        value: demoGetValue(
          record,
          config.filename ? renderTemplate(config.filename, vars, { ...meta }) : undefined,
        ),
      };
    },
  },
  {
    type: 'email.send',
    label: '发送邮件',
    category: 'email',
    availability: 'both',
    schema: withDemo(
      z.object({
        to: z.string().default(''),
        subject: z.string().optional(),
        body: z.string().optional(),
        html: z.string().optional(),
        images: z.record(z.string(), z.string()).optional(),
      }),
    ),
    fields: [
      { key: 'to', label: '收件人', type: 'text', placeholder: 'team@example.com' },
      { key: 'subject', label: '主题', type: 'text', placeholder: '支持 {{ vars.topic }}' },
      {
        key: 'body',
        label: '正文（纯文本）',
        type: 'textarea',
        group: 'text',
        groupLabel: '纯文本',
      },
      {
        key: 'html',
        label: '正文（HTML）',
        type: 'textarea',
        description: '图片可用 {{ images.logo }} 引用 R2 文件',
        group: 'html',
        groupLabel: 'HTML',
      },
      {
        key: 'images',
        label: '图片',
        type: 'keyvalue',
        description: '名称 → R2 key、public URL 或 {{ vars.file.key }}',
        group: 'html',
        groupLabel: 'HTML',
      },
      ...demoFields,
    ],
    async execute({ config, meta }) {
      return {
        value: {
          ok: true,
          to: config.to,
          messageId: `demo-${meta.nodeId}-${meta.stepId}`,
        },
      };
    },
  },
  {
    type: 'http.request',
    label: 'HTTP 请求',
    category: 'http',
    availability: 'both',
    schema: withDemo(
      z.object({
        url: z.string().default(''),
        method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']).default('GET'),
        headers: z.record(z.string(), z.string()).optional(),
        body: z.string().optional(),
        responseType: z.enum(['auto', 'json', 'text', 'file']).default('json'),
        persist: z.boolean().optional(),
        key: z.string().default(''),
        demoStatus: z.number().optional(),
        demoBody: z.unknown().optional(),
      }),
    ),
    fields: [
      { key: 'url', label: 'URL', type: 'text', placeholder: 'https://api.example.com' },
      {
        key: 'method',
        label: '方法',
        type: 'select',
        options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((value) => ({
          value,
          label: value,
        })),
        defaultValue: 'GET',
      },
      {
        key: 'responseType',
        label: '响应类型',
        type: 'select',
        description: '文件模式返回 FileRef；可选择直接落盘到 R2',
        options: [
          { value: 'json', label: 'JSON' },
          { value: 'text', label: '文本' },
          { value: 'file', label: '文件' },
        ],
        defaultValue: 'json',
      },
      {
        key: 'persist',
        label: '直接落盘到 R2',
        type: 'boolean',
        description:
          '仅文件模式。关闭时只向下游传递 FileRef；DO 被回收后文件数据无法恢复',
        defaultValue: false,
        visibleWhen: [{ key: 'responseType', equals: 'file' }],
      },
      {
        key: 'key',
        label: '文件名 / Key',
        type: 'r2-key',
        placeholder: 'files/{{ meta.flowId }}/download.png',
        description: '相对 key 会存入 flows/<flowId>/；留空按节点自动命名',
        visibleWhen: [
          { key: 'responseType', equals: 'file' },
          { key: 'persist', equals: true },
        ],
      },
      {
        key: 'headers',
        label: 'Headers',
        type: 'keyvalue',
        description: '值支持 {{ vars.x }} 模板',
      },
      { key: 'body', label: 'Body', type: 'textarea', description: '支持 {{ vars.x }} 模板' },
      { key: 'demoStatus', label: 'Demo 状态码', type: 'number' },
      ...demoFields,
    ],
    async execute({ config }) {
      return {
        value: {
          status: config.demoStatus ?? 200,
          body: config.demoBody ?? { ok: true },
        },
      };
    },
  },
  {
    type: 'data.set',
    label: '设置变量',
    category: 'data',
    availability: 'both',
    sync: true,
    schema: withDemo(
      z.object({
        value: z.unknown().optional(),
      }),
    ),
    fields: [],
    async execute({ config }) {
      return { value: config.value };
    },
  },
  {
    type: 'data.template',
    label: '模板字符串',
    category: 'data',
    availability: 'both',
    sync: true,
    schema: withDemo(
      z.object({
        template: z.string().default(''),
      }),
    ),
    fields: [],
    async execute({ config, vars }): Promise<ActionOutput> {
      return { value: renderTemplate(config.template ?? '', vars) };
    },
  },
  {
    type: 'data.validate',
    label: '校验数据',
    category: 'data',
    availability: 'both',
    sync: true,
    schema: withDemo(
      z.object({
        path: z.string().optional(),
        schema: z.unknown().optional(),
      }),
    ),
    fields: [],
    async execute() {
      return { value: { valid: true, errors: [] } };
    },
  },
];
