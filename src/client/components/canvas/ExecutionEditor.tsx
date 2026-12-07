import { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/client/components/ui/dropdown-menu';
import {
  defaultActionRegistry,
  listActions,
  validateActionStep,
  type ActionDefinition,
  type ActionField,
} from '@/common/actions';
import { getFlowRepository } from '@/client/persistence';
import { useEditorSelector } from '@/client/stores';
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/client/components/ui/tabs';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/client/components/ui/select';
import { loadAllowedRecipients } from '@/client/lib/emailRecipients';
import { AssignmentFields } from './AssignmentFields';
import { VarsInput } from './VarsInput';
import { formatBytes, type FileRef } from '@/common/model';
import type {
  ActionStep,
  FlowNode,
  FlowNodeData,
  NodeExecution,
  WaitSpec,
} from '@/common/model';

const fieldClass =
  'w-full rounded border border-border bg-background px-2 py-1.5 text-sm outline-none focus:border-ring';
const smallFieldClass =
  'w-full rounded border border-border bg-background px-1.5 py-1 text-[11px] outline-none focus:border-ring';
const labelClass = 'mb-1 block text-[11px] font-medium text-muted-foreground';

/** Sentinel value for "no assignee, use the first allowed recipient". */
const ASSIGNEE_DEFAULT = '__default__';

function literalText(value: unknown): string {
  if (value === undefined) return '';
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function parseLiteral(text: string): unknown {
  if (text.trim() === '') return '';
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function defaultConfig(definition: ActionDefinition): Record<string, unknown> {
  const config: Record<string, unknown> = {};
  for (const field of definition.fields) {
    if (field.defaultValue !== undefined) {
      config[field.key] = field.defaultValue;
    }
  }
  return config;
}

function defaultInvokeStep(): ActionStep {
  const definition = defaultActionRegistry.get('ai.complete');
  return {
    id: 'action',
    type: 'ai.complete',
    config: definition ? defaultConfig(definition) : {},
  };
}

function defaultWait(): WaitSpec {
  return {
    kind: 'event',
    events: [{ name: 'CONTINUE', label: '继续' }],
    timeoutMs: 60_000,
  };
}

function R2KeyInput({
  field,
  value,
  onChange,
}: {
  field: ActionField;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  const cloud = getFlowRepository().mode === 'cloud';
  const flowId = useEditorSelector((snapshot) => snapshot.context.doc.id);
  const [files, setFiles] = useState<FileRef[] | null>(null);
  const [status, setStatus] = useState<'idle' | 'loading' | 'error' | 'ready'>(
    'idle',
  );
  const [message, setMessage] = useState<string | null>(null);

  const load = async () => {
    if (status === 'loading') return;
    setStatus('loading');
    setMessage(null);
    try {
      const response = await fetch(
        `/api/flows/${encodeURIComponent(flowId)}/assets`,
      );
      if (!response.ok) {
        setFiles([]);
        setStatus('error');
        setMessage('读取流程文件失败，可手动填写 key');
        return;
      }
      const body = (await response.json()) as { files?: FileRef[] };
      const list = body.files ?? [];
      setFiles(list);
      setStatus('ready');
      if (list.length === 0) setMessage('该流程还没有写入文件');
    } catch (error) {
      setFiles([]);
      setStatus('error');
      setMessage(error instanceof Error ? error.message : '读取流程文件失败');
    }
  };

  return (
    <div className="flex items-center gap-1">
      <div className="min-w-0 flex-1">
        <VarsInput
          mode="template"
          ariaLabel={field.label}
          placeholder={field.placeholder}
          value={String(value ?? '')}
          onChange={onChange}
        />
      </div>
      {cloud && (
        <DropdownMenu>
          <DropdownMenuTrigger
            type="button"
            aria-label="浏览流程文件"
            title="浏览流程文件"
            className="shrink-0 rounded border border-border bg-background px-1.5 py-1 text-[10px] text-muted-foreground hover:bg-muted hover:text-foreground"
            onClick={() => void load()}
          >
            浏览
          </DropdownMenuTrigger>
          <DropdownMenuContent className="max-h-64 w-64 overflow-y-auto">
            {status === 'loading' && (
              <div className="px-2 py-1 text-[10px] text-muted-foreground">
                读取中…
              </div>
            )}
            {message && (
              <div className="px-2 py-1 text-[10px] text-muted-foreground">
                {message}
              </div>
            )}
            {files?.map((file) => (
              <DropdownMenuItem
                key={file.key ?? file.url ?? file.filename}
                onClick={() => onChange(file.key ?? '')}
              >
                <span className="min-w-0 truncate font-mono">{file.filename}</span>
                <DropdownMenuShortcut>{formatBytes(file.size)}</DropdownMenuShortcut>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

function ActionFieldInput({
  field,
  value,
  onChange,
}: {
  field: ActionField;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  if (field.type === 'boolean') {
    return (
      <div>
        <label className="flex items-center gap-2 text-[11px]">
          <input
            type="checkbox"
            checked={Boolean(value)}
            onChange={(event) => onChange(event.target.checked)}
          />
          {field.label}
        </label>
        {field.description && (
          <p className="mt-0.5 text-[10px] text-muted-foreground">
            {field.description}
          </p>
        )}
      </div>
    );
  }

  if (field.type === 'select') {
    return (
      <select
        className={smallFieldClass}
        aria-label={field.label}
        value={String(value ?? '')}
        onChange={(event) => onChange(event.target.value)}
      >
        {field.options?.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
        {value != null &&
          !field.options?.some((option) => option.value === String(value)) && (
            <option value={String(value)}>{String(value)}（旧配置）</option>
          )}
      </select>
    );
  }

  if (field.type === 'textarea') {
    return (
      <VarsInput
        mode="template"
        multiline
        rows={2}
        ariaLabel={field.label}
        placeholder={field.placeholder}
        value={String(value ?? '')}
        onChange={onChange}
      />
    );
  }

  if (field.type === 'number') {
    return (
      <input
        type="number"
        className={smallFieldClass}
        aria-label={field.label}
        placeholder={field.placeholder}
        value={value === undefined || value === null ? '' : String(value)}
        onChange={(event) =>
          onChange(
            event.target.value === '' ? undefined : Number(event.target.value),
          )
        }
      />
    );
  }

  if (field.type === 'tags') {
    return (
      <input
        className={smallFieldClass}
        aria-label={field.label}
        placeholder={field.placeholder}
        value={Array.isArray(value) ? value.join(', ') : String(value ?? '')}
        onChange={(event) =>
          onChange(
            event.target.value
              .split(',')
              .map((item) => item.trim())
              .filter(Boolean),
          )
        }
      />
    );
  }

  if (field.type === 'keyvalue') {
    const rows: Array<[string, string]> =
      value && typeof value === 'object' && !Array.isArray(value)
        ? Object.entries(value as Record<string, unknown>).map(([key, item]) => [
            key,
            String(item ?? ''),
          ])
        : [];
    const update = (next: Array<[string, string]>) => {
      onChange(Object.fromEntries(next));
    };

    return (
      <div className="space-y-1">
        {rows.map(([name, item], index) => (
          <div key={index} className="flex items-center gap-1">
            <input
              className={`${smallFieldClass} min-w-0 flex-1`}
              aria-label={`${field.label} 名称 ${index + 1}`}
              placeholder="Header"
              value={name}
              onChange={(event) =>
                update(
                  rows.map((row, rowIndex) =>
                    rowIndex === index
                      ? [event.target.value, row[1]]
                      : row,
                  ),
                )
              }
            />
            <div className="min-w-0 flex-1">
              <VarsInput
                mode="template"
                ariaLabel={`${field.label} 值 ${index + 1}`}
                placeholder="值（支持模板）"
                value={item}
                onChange={(next) =>
                  update(
                    rows.map((row, rowIndex) =>
                      rowIndex === index ? [row[0], next] : row,
                    ),
                  )
                }
              />
            </div>
            <button
              type="button"
              aria-label={`删除 ${field.label} ${index + 1}`}
              title="删除"
              className="rounded p-0.5 text-destructive hover:bg-destructive/10"
              onClick={() =>
                update(rows.filter((_, rowIndex) => rowIndex !== index))
              }
            >
              <Trash2 className="size-3" />
            </button>
          </div>
        ))}
        <button
          type="button"
          aria-label={`添加 ${field.label}`}
          className="flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground"
          onClick={() => update([...rows, ['', '']])}
        >
          <Plus className="size-3" />
          添加 {field.label}
        </button>
      </div>
    );
  }

  if (field.type === 'r2-key') {
    return (
      <R2KeyInput field={field} value={value} onChange={onChange} />
    );
  }

  return (
    <VarsInput
      mode="template"
      ariaLabel={field.label}
      placeholder={field.placeholder}
      value={String(value ?? '')}
      onChange={onChange}
    />
  );
}

function hasFieldValue(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === 'string') return value.trim() !== '';
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'object') return Object.keys(value).length > 0;
  return true;
}

function ActionConfigForm({
  definition,
  config,
  onChange,
}: {
  definition: ActionDefinition;
  config: Record<string, unknown>;
  onChange: (config: Record<string, unknown>) => void;
}) {
  const fields = definition.fields.filter(
    (field) =>
      !field.visibleWhen ||
      field.visibleWhen.every(
        (condition) => config[condition.key] === condition.equals,
      ),
  );
  const firstGrouped = fields.findIndex((field) => field.group);
  const groups: Array<{ id: string; label: string; fields: ActionField[] }> = [];
  for (const field of fields) {
    if (!field.group) continue;
    let group = groups.find((item) => item.id === field.group);
    if (!group) {
      group = {
        id: field.group,
        label: field.groupLabel ?? field.group,
        fields: [],
      };
      groups.push(group);
    }
    group.fields.push(field);
  }

  const [activeGroup, setActiveGroup] = useState<string | null>(() => {
    const match = groups.find((group) =>
      group.fields.some((field) => hasFieldValue(config[field.key])),
    );
    return match?.id ?? groups[0]?.id ?? null;
  });

  // Keep the selected tab in sync when a different node with the same action
  // type is selected (the component stays mounted).
  useEffect(() => {
    if (!activeGroup) return;
    const current = groups.find((group) => group.id === activeGroup);
    if (current?.fields.some((field) => hasFieldValue(config[field.key]))) {
      return;
    }
    const match = groups.find((group) =>
      group.fields.some((field) => hasFieldValue(config[field.key])),
    );
    if (match) setActiveGroup(match.id);
  }, [activeGroup, config]);

  const renderField = (field: ActionField) => (
    <div key={field.key}>
      {field.type !== 'boolean' && (
        <div className="text-[10px] text-muted-foreground">
          {field.label}
          {field.description && (
            <span className="ml-1 opacity-70">· {field.description}</span>
          )}
        </div>
      )}
      <ActionFieldInput
        field={field}
        value={config[field.key]}
        onChange={(value) => onChange({ ...config, [field.key]: value })}
      />
    </div>
  );

  if (definition.fields.length === 0) {
    return (
      <p className="text-[10px] text-muted-foreground">
        该动作没有额外配置。
      </p>
    );
  }

  if (groups.length === 0) {
    return (
      <div className="space-y-1.5">{fields.map(renderField)}</div>
    );
  }

  const before =
    firstGrouped < 0
      ? fields.filter((field) => !field.group)
      : fields.slice(0, firstGrouped).filter((field) => !field.group);
  const after =
    firstGrouped < 0
      ? []
      : fields.slice(firstGrouped).filter((field) => !field.group);

  const switchGroup = (next: string) => {
    setActiveGroup(next);
    let changed = false;
    const updated = { ...config };
    for (const group of groups) {
      if (group.id === next) continue;
      for (const field of group.fields) {
        if (hasFieldValue(updated[field.key])) {
          updated[field.key] = undefined;
          changed = true;
        }
      }
    }
    if (changed) onChange(updated);
  };

  return (
    <div className="space-y-1.5">
      {before.map(renderField)}
      <Tabs
        value={activeGroup ?? groups[0].id}
        onValueChange={(value) => {
          if (value !== null) switchGroup(String(value));
        }}
      >
        <TabsList>
          {groups.map((group) => (
            <TabsTrigger key={group.id} value={group.id}>
              {group.label}
            </TabsTrigger>
          ))}
        </TabsList>
        {groups.map((group) => (
          <TabsContent key={group.id} value={group.id}>
            <div className="space-y-1.5">
              {group.fields.map(renderField)}
            </div>
          </TabsContent>
        ))}
      </Tabs>
      {after.map(renderField)}
    </div>
  );
}

function InstantSteps({
  steps,
  onChange,
}: {
  steps: ActionStep[];
  onChange: (steps: ActionStep[]) => void;
}) {
  const addStep = (type: 'data.set' | 'data.template') => {
    const prefix = type === 'data.set' ? 'set' : 'template';
    let index = steps.length + 1;
    while (steps.some((step) => step.id === `${prefix}${index}`)) {
      index += 1;
    }
    onChange([
      ...steps,
      {
        id: `${prefix}${index}`,
        type,
        config: type === 'data.set' ? { value: '' } : { template: '' },
        assignTo: '',
      },
    ]);
  };

  return (
    <div>
      <div className="flex items-center justify-between">
        <div className={labelClass}>写入变量（按顺序执行）</div>
        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label="添加步骤"
            title="添加步骤"
            className="rounded p-0.5 text-muted-foreground outline-none hover:bg-muted hover:text-foreground"
          >
            <Plus className="size-3.5" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuItem onClick={() => addStep('data.set')}>
              设置变量
              <DropdownMenuShortcut>data.set</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => addStep('data.template')}>
              模板字符串
              <DropdownMenuShortcut>data.template</DropdownMenuShortcut>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className="mt-1 space-y-2">
        {steps.length === 0 && (
          <p className="text-[10px] text-muted-foreground">
            暂无写入步骤。添加后，节点进入时会按顺序写入 vars。
          </p>
        )}
        {steps.map((step) => (
          <div
            key={step.id}
            className="space-y-1 rounded border border-border bg-muted/20 p-1.5"
          >
            <div className="flex items-center justify-between">
              <span className="font-mono text-[10px] text-muted-foreground">
                {step.type}
              </span>
              <button
                type="button"
                aria-label={`删除步骤 ${step.id}`}
                title="删除步骤"
                className="rounded p-0.5 text-destructive hover:bg-destructive/10"
                onClick={() =>
                  onChange(steps.filter((item) => item.id !== step.id))
                }
              >
                <Trash2 className="size-3" />
              </button>
            </div>
            <AssignmentFields
              assignTo={step.assignTo ?? ''}
              valueFrom={step.valueFrom ?? ''}
              assignLabel="写入路径"
              assignPlaceholder={`默认 vars.${step.id}`}
              showValueFrom={false}
              onAssignToChange={(next) =>
                onChange(
                  steps.map((item) =>
                    item.id === step.id
                      ? { ...item, assignTo: next || undefined }
                      : item,
                  ),
                )
              }
              onValueFromChange={() => undefined}
            />
            <div>
              <div className={labelClass}>执行条件（可选）</div>
              <VarsInput
                mode="expression"
                ariaLabel="步骤条件"
                placeholder="执行条件（可选），例如 vars.ready"
                value={step.when ?? ''}
                onChange={(next) =>
                  onChange(
                    steps.map((item) =>
                      item.id === step.id
                        ? { ...item, when: next || undefined }
                        : item,
                    ),
                  )
                }
              />
            </div>
            {step.type === 'data.template' ? (
              <div>
                <div className={labelClass}>模板内容</div>
                <VarsInput
                  mode="template"
                  multiline
                  rows={2}
                  ariaLabel="模板内容"
                  placeholder="例如 发送到 {{ vars.getRes.url }}"
                  value={String(step.config?.template ?? '')}
                  onChange={(next) =>
                    onChange(
                      steps.map((item) =>
                        item.id === step.id
                          ? {
                              ...item,
                              config: {
                                ...item.config,
                                template: next,
                              },
                            }
                          : item,
                      ),
                    )
                  }
                />
                <p className="mt-0.5 text-[10px] text-muted-foreground">
                  <sup>*</sup> 支持任意文本输入，可用{' '}
                  <code className="font-mono">{'{{ vars.x }}'}</code> 插值。
                </p>
              </div>
            ) : step.type === 'data.set' ? (
              <div>
                <div className={labelClass}>写入值</div>
                <VarsInput
                  mode="template"
                  ariaLabel="写入值"
                  placeholder="JSON、文本或 {{ vars.abc.efg }}"
                  value={literalText(step.config?.value)}
                  onChange={(next) =>
                    onChange(
                      steps.map((item) =>
                        item.id === step.id
                          ? {
                              ...item,
                              config: {
                                ...item.config,
                                value: parseLiteral(next),
                              },
                            }
                          : item,
                      ),
                    )
                  }
                />
                <p className="mt-0.5 text-[10px] text-muted-foreground">
                  <sup>*</sup> 支持 JSON / 纯文本，以及{' '}
                  <code className="font-mono">{'{{ vars.x }}'}</code>{' '}
                  形式的 JSONata 表达式（保留类型）。
                </p>
              </div>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}

function InvokeEditor({
  execution,
  onChange,
}: {
  execution: Extract<NodeExecution, { kind: 'invoke' }>;
  onChange: (execution: NodeExecution) => void;
}) {
  const step = execution.invoke;
  const definition = defaultActionRegistry.get(step.type);
  const editorMode = getFlowRepository().mode;
  const options = listActions(defaultActionRegistry).filter(
    (item) =>
      !item.sync &&
      (item.availability === 'both' || item.availability === editorMode),
  );
  const currentUnavailable =
    definition && !options.some((item) => item.type === definition.type);
  const validation = validateActionStep(step, {
    mode: editorMode,
    requireAsync: true,
  });

  return (
    <div className="space-y-2">
      <div>
        <div className={labelClass}>异步动作</div>
        <select
          className={smallFieldClass}
          aria-label="异步动作"
          value={step.type}
          onChange={(event) => {
            const next = defaultActionRegistry.get(event.target.value);
            onChange({
              ...execution,
              invoke: {
                ...step,
                type: event.target.value,
                config: next ? defaultConfig(next) : {},
              },
            });
          }}
        >
          {currentUnavailable && definition && (
            <option value={definition.type} disabled>
              {definition.label} · {definition.type}
              （{definition.sync ? '同步动作，不可用于 invoke' : '当前不可用'}）
            </option>
          )}
          {options.map((item) => (
            <option key={item.type} value={item.type}>
              {item.label} · {item.type}
            </option>
          ))}
        </select>
      </div>

      {definition && (
        <ActionConfigForm
          key={definition.type}
          definition={definition}
          config={(step.config ?? {}) as Record<string, unknown>}
          onChange={(config) =>
            onChange({
              ...execution,
              invoke: { ...step, config },
            })
          }
        />
      )}

      <AssignmentFields
        assignTo={step.assignTo ?? ''}
        valueFrom={step.valueFrom ?? ''}
        assignLabel="输出写入 vars"
        assignPlaceholder="默认 vars.<nodeId>"
        valueLabel="取值表达式"
        valuePlaceholder="output.file 或 {{ vars.response.body }}"
        valueHint="留空写入完整输出；可用 JSONata 选取嵌套数据，如 output.file 或 {{ vars.abc.efg }}。"
        onAssignToChange={(next) =>
          onChange({
            ...execution,
            invoke: { ...step, assignTo: next || undefined },
          })
        }
        onValueFromChange={(next) =>
          onChange({
            ...execution,
            invoke: { ...step, valueFrom: next || undefined },
          })
        }
      />

      {!validation.ok && (
        <p className="text-[10px] text-destructive">{validation.message}</p>
      )}
    </div>
  );
}

function WaitEditor({
  execution,
  onChange,
}: {
  execution: Extract<NodeExecution, { kind: 'wait' }>;
  onChange: (execution: NodeExecution) => void;
}) {
  const wait = execution.wait;

  const [recipients, setRecipients] = useState<string[]>([]);
  useEffect(() => {
    if (wait.kind !== 'human') return;
    if (getFlowRepository().mode !== 'cloud') return;
    let cancelled = false;
    void loadAllowedRecipients().then((list) => {
      if (!cancelled) setRecipients(list);
    });
    return () => {
      cancelled = true;
    };
  }, [wait.kind]);

  const changeWait = (next: WaitSpec) =>
    onChange({ ...execution, wait: next });

  return (
    <div className="space-y-2">
      <div>
        <div className={labelClass}>等待方式</div>
        <select
          className={smallFieldClass}
          aria-label="等待方式"
          value={wait.kind}
          onChange={(event) => {
            const kind = event.target.value as WaitSpec['kind'];
            if (kind === 'delay') {
              changeWait({ kind: 'delay', durationMs: 5000 });
            } else {
              const existingEvents =
                wait.kind === 'delay'
                  ? [{ name: 'CONTINUE', label: '继续' }]
                  : wait.events;
              const existingTimeout =
                wait.kind === 'delay' ? undefined : wait.timeoutMs;
              changeWait(
                kind === 'human'
                  ? {
                      kind: 'human',
                      prompt: '',
                      events: existingEvents,
                      timeoutMs: existingTimeout,
                    }
                  : {
                      kind: 'event',
                      events: existingEvents,
                      timeoutMs: existingTimeout,
                    },
              );
            }
          }}
        >
          <option value="event">等待事件</option>
          <option value="human">等待人工反馈</option>
          <option value="delay">延时</option>
        </select>
      </div>

      {wait.kind === 'delay' ? (
        <div>
          <div className={labelClass}>延时 (ms)</div>
          <input
            type="number"
            aria-label="延时毫秒"
            className={smallFieldClass}
            value={wait.durationMs}
            onChange={(event) =>
              changeWait({
                kind: 'delay',
                durationMs: Math.max(0, Number(event.target.value) || 0),
              })
            }
          />
        </div>
      ) : (
        <>
          {wait.kind === 'human' && (
            <>
              <div>
                <div className={labelClass}>提示</div>
                <VarsInput
                  mode="template"
                  multiline
                  rows={2}
                  ariaLabel="人工提示"
                  value={wait.prompt}
                  onChange={(next) => changeWait({ ...wait, prompt: next })}
                />
              </div>
              <div>
                <div className={labelClass}>处理人</div>
                {recipients.length > 0 ? (
                  <Select
                    value={wait.assignee || ASSIGNEE_DEFAULT}
                    onValueChange={(value) =>
                      changeWait({
                        ...wait,
                        assignee:
                          value && value !== ASSIGNEE_DEFAULT
                            ? value
                            : undefined,
                      })
                    }
                  >
                    <SelectTrigger aria-label="处理人">
                      <SelectValue>
                        {(value) =>
                          value === ASSIGNEE_DEFAULT
                            ? '默认（首个允许地址）'
                            : String(value)
                        }
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ASSIGNEE_DEFAULT}>
                        默认（首个允许地址）
                      </SelectItem>
                      {recipients.map((email) => (
                        <SelectItem key={email} value={email}>
                          {email}
                        </SelectItem>
                      ))}
                      {wait.assignee &&
                        !recipients.includes(wait.assignee) && (
                          <SelectItem value={wait.assignee}>
                            {wait.assignee}（不在白名单，将重定向）
                          </SelectItem>
                        )}
                    </SelectContent>
                  </Select>
                ) : (
                  <VarsInput
                    mode="template"
                    ariaLabel="处理人"
                    value={wait.assignee ?? ''}
                    onChange={(next) =>
                      changeWait({
                        ...wait,
                        assignee: next || undefined,
                      })
                    }
                  />
                )}
              </div>
            </>
          )}

          <div>
            <div className="flex items-center justify-between">
              <div className={labelClass}>事件</div>
              <button
                type="button"
                aria-label="添加等待事件"
                className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                onClick={() => {
                  let index = wait.events.length + 1;
                  while (
                    wait.events.some((event) => event.name === `EVENT_${index}`)
                  ) {
                    index += 1;
                  }
                  changeWait({
                    ...wait,
                    events: [
                      ...wait.events,
                      { name: `EVENT_${index}`, label: `事件 ${index}` },
                    ],
                  });
                }}
              >
                <Plus className="size-3" />
              </button>
            </div>
            <div className="space-y-1">
              {wait.events.map((event) => (
                <div
                  key={event.name}
                  className="space-y-1 rounded border border-border/60 p-1"
                >
                  <div className="flex items-center gap-1">
                    <input
                      className={smallFieldClass}
                      aria-label="事件名"
                      placeholder="事件名"
                      value={event.name}
                      onChange={(changeEvent) =>
                        changeWait({
                          ...wait,
                          events: wait.events.map((item) =>
                            item.name === event.name
                              ? { ...item, name: changeEvent.target.value }
                              : item,
                          ),
                        })
                      }
                    />
                    <button
                      type="button"
                      aria-label={`删除事件 ${event.name}`}
                      className="rounded p-0.5 text-destructive hover:bg-destructive/10"
                      onClick={() =>
                        changeWait({
                          ...wait,
                          events: wait.events.filter(
                            (item) => item.name !== event.name,
                          ),
                        })
                      }
                    >
                      <Trash2 className="size-3" />
                    </button>
                  </div>
                  <div className="flex items-center gap-1">
                    <input
                      className={smallFieldClass}
                      aria-label="事件标签"
                      placeholder="标签"
                      value={event.label ?? ''}
                      onChange={(changeEvent) =>
                        changeWait({
                          ...wait,
                          events: wait.events.map((item) =>
                            item.name === event.name
                              ? { ...item, label: changeEvent.target.value }
                              : item,
                          ),
                        })
                      }
                    />
                    <VarsInput
                      mode="key"
                      ariaLabel="事件写入路径"
                      placeholder="写入 vars"
                      value={event.assignTo ?? ''}
                      onChange={(next) =>
                        changeWait({
                          ...wait,
                          events: wait.events.map((item) =>
                            item.name === event.name
                              ? { ...item, assignTo: next || undefined }
                              : item,
                          ),
                        })
                      }
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div>
            <div className={labelClass}>超时 (ms，留空不超时)</div>
            <input
              type="number"
              aria-label="等待超时"
              className={smallFieldClass}
              value={wait.timeoutMs ?? ''}
              onChange={(event) =>
                changeWait({
                  ...wait,
                  timeoutMs:
                    event.target.value === ''
                      ? undefined
                      : Math.max(0, Number(event.target.value) || 0),
                })
              }
            />
          </div>
        </>
      )}
    </div>
  );
}

/**
 * Configures a task node's execution mode: instant writes, a single async
 * action with retries, or a wait state (event / human / delay).
 */
export function ExecutionEditor({
  node,
  update,
}: {
  node: FlowNode;
  update: (data: Partial<FlowNodeData>) => void;
}) {
  const execution: NodeExecution = node.data.execution ?? {
    kind: 'instant',
    steps: [],
  };

  const changeKind = (kind: NodeExecution['kind']) => {
    if (kind === execution.kind) return;
    if (kind === 'instant') {
      update({ execution: { kind: 'instant', steps: [] } });
    } else if (kind === 'invoke') {
      update({
        execution: {
          kind: 'invoke',
          steps: [],
          invoke: defaultInvokeStep(),
        },
      });
    } else if (kind === 'wait') {
      update({ execution: { kind: 'wait', wait: defaultWait() } });
    } else {
      update({
        execution: { kind: 'final', outcome: 'success' },
      });
    }
  };

  return (
    <div className="space-y-3 rounded border bg-muted/20 p-2">
      <div>
        <div className={labelClass}>执行模式</div>
        <select
          className={smallFieldClass}
          aria-label="执行模式"
          value={execution.kind}
          onChange={(event) =>
            changeKind(event.target.value as NodeExecution['kind'])
          }
        >
          <option value="instant">即时 / 写变量</option>
          <option value="invoke">异步动作</option>
          <option value="wait">等待（事件 / 人工 / 延时）</option>
        </select>
      </div>

      {execution.kind === 'instant' && (
        <InstantSteps
          steps={execution.steps ?? []}
          onChange={(steps) =>
            update({ execution: { ...execution, steps } })
          }
        />
      )}

      {execution.kind === 'invoke' && (
        <InvokeEditor
          execution={execution}
          onChange={(next) => update({ execution: next })}
        />
      )}

      {execution.kind === 'wait' && (
        <WaitEditor
          execution={execution}
          onChange={(next) => update({ execution: next })}
        />
      )}

      {execution.kind === 'final' && (
        <p className="text-[10px] text-muted-foreground">
          结束状态不接受动作；请使用 end 节点。
        </p>
      )}
    </div>
  );
}
