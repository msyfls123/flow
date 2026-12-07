import type { z } from 'zod';

export type ActionCategory =
  | 'ai'
  | 'storage'
  | 'email'
  | 'http'
  | 'data'
  | 'human';

export type ActionAvailability = 'demo' | 'cloud' | 'both';

export type ActionFieldType =
  | 'text'
  | 'textarea'
  | 'number'
  | 'boolean'
  | 'select'
  | 'tags'
  /** Editable name/value pairs, stored as `Record<string, string>`. */
  | 'keyvalue'
  /** R2 key input with a picker for files under `flows/<flowId>/`. */
  | 'r2-key';

export interface ActionField {
  key: string;
  label: string;
  type: ActionFieldType;
  placeholder?: string;
  description?: string;
  options?: Array<{ value: string; label: string }>;
  defaultValue?: unknown;
  /** Groups mutually exclusive inputs into a tab (e.g. text vs html). */
  group?: string;
  /** Tab label for the group. */
  groupLabel?: string;
  /** Show this field only when all conditions match the current config. */
  visibleWhen?: Array<{ key: string; equals: unknown }>;
}

export interface ActionMeta {
  runId: string;
  flowId: string;
  nodeId: string;
  stepId: string;
}

export interface ActionContext<C = unknown> {
  config: C;
  vars: Record<string, unknown>;
  meta: ActionMeta;
  signal: AbortSignal;
}

export interface ActionArtifact {
  key: string;
  mime: string;
  size: number;
}

export interface ActionOutput {
  value: unknown;
  artifact?: ActionArtifact;
}

export interface ActionDefinition<C = unknown> {
  type: string;
  label: string;
  category: ActionCategory;
  availability: ActionAvailability;
  /** Synchronous actions can be used in `instant.steps`. */
  sync?: boolean;
  timeoutMs?: number;
  schema: z.ZodType<C>;
  /** Human-friendly config fields rendered by the Inspector. */
  fields: ActionField[];
  execute(context: ActionContext<C>): Promise<ActionOutput>;
}

export type ActionRegistry = Map<string, ActionDefinition>;

export const CATEGORY_LABELS: Record<ActionCategory, string> = {
  ai: 'AI',
  storage: '存储',
  email: '邮件',
  http: 'HTTP',
  data: '数据',
  human: '人工',
};
