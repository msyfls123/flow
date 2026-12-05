import { z } from 'zod';
import { evaluateExpression } from '@/common/expression';
import type {
  ActionDefinition,
  ActionField,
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
): string {
  return template.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_, expression: string) => {
    try {
      const value = evaluateExpression(expression.trim(), {
        vars,
        meta: {},
      });
      return value == null ? '' : String(value);
    } catch {
      return '';
    }
  });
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
    availability: 'cloud',
    schema: withDemo(
      z.object({
        key: z.string().default(''),
        body: z.string().optional(),
        contentType: z.string().optional(),
      }),
    ),
    fields: [
      { key: 'key', label: '对象 Key', type: 'text', placeholder: 'runs/{{ meta.runId }}/out.json' },
      { key: 'body', label: '内容', type: 'textarea' },
      { key: 'contentType', label: 'Content-Type', type: 'text' },
      ...demoFields,
    ],
    async execute({ config }) {
      return {
        value: {
          key: config.key,
          size: config.body?.length ?? 0,
          etag: 'demo-etag',
        },
      };
    },
  },
  {
    type: 'r2.getObject',
    label: 'R2 读取对象',
    category: 'storage',
    availability: 'cloud',
    schema: withDemo(
      z.object({
        key: z.string().default(''),
        demoBody: z.unknown().optional(),
      }),
    ),
    fields: [
      { key: 'key', label: '对象 Key', type: 'text' },
      { key: 'demoBody', label: 'Demo 内容', type: 'text' },
      ...demoFields,
    ],
    async execute({ config }) {
      return {
        value: {
          key: config.key,
          body: config.demoBody ?? null,
        },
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
      }),
    ),
    fields: [
      { key: 'to', label: '收件人', type: 'text', placeholder: 'team@example.com' },
      { key: 'subject', label: '主题', type: 'text', placeholder: '支持 {{ vars.topic }}' },
      { key: 'body', label: '正文', type: 'textarea' },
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
