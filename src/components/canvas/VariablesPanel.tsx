import { useState, type ReactNode } from 'react';
import { Check, Pencil, Plus, Trash2, X } from 'lucide-react';
import { varsReference } from '@/core/expression';
import type { ValueType, VariableDef } from '@/core/model';
import { useEditorActorRef, useEditorSelector } from '@/stores';
import { cn } from '@/lib/utils';

const VALUE_TYPES: ValueType[] = [
  'string',
  'number',
  'boolean',
  'object',
  'file',
  'any',
];

function formatValue(value: unknown): string {
  if (typeof value === 'string') return JSON.stringify(value);
  if (value === undefined) return 'undefined';
  try {
    const text = JSON.stringify(value);
    return text === undefined ? String(value) : text;
  } catch {
    return String(value);
  }
}

function valueType(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

function statusLabel(status: string | undefined): string {
  switch (status) {
    case 'active':
      return '运行中';
    case 'done':
      return '已完成';
    case 'error':
      return '失败';
    case 'stopped':
      return '已停止';
    default:
      return '未运行';
  }
}

function Section({
  title,
  hint,
  action,
  children,
}: {
  title: string;
  hint?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-[10px] font-medium tracking-wide text-muted-foreground">
          {title}
        </h4>
        <div className="flex items-center gap-1">
          {hint && (
            <span className="text-[10px] text-muted-foreground">{hint}</span>
          )}
          {action}
        </div>
      </div>
      {children}
    </section>
  );
}

function ReferenceRow({
  reference,
  label,
  meta,
  value,
  onInsert,
  actions,
}: {
  reference: string;
  label?: string;
  meta: string;
  value?: string;
  onInsert?: (reference: string) => void;
  actions?: ReactNode;
}) {
  const info = (
    <>
      <div className="min-w-0 text-left">
        <div className="truncate font-mono text-[10px] text-foreground">
          {reference}
        </div>
        {label && (
          <div className="truncate text-[10px] text-muted-foreground">
            {label}
          </div>
        )}
      </div>
      <div className="ml-2 min-w-0 shrink-0 text-right">
        <div className="text-[10px] text-muted-foreground">{meta}</div>
        {value !== undefined && (
          <div
            className="max-w-32 truncate font-mono text-[10px] text-foreground/80"
            title={value}
          >
            {value}
          </div>
        )}
      </div>
    </>
  );

  return (
    <div className="flex items-center gap-1 rounded px-2 py-1 hover:bg-muted/60">
      {onInsert ? (
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left"
          title={`插入 ${reference}`}
          onClick={() => onInsert(reference)}
        >
          {info}
        </button>
      ) : (
        <div className="flex min-w-0 flex-1 items-center justify-between gap-2">
          {info}
        </div>
      )}
      {actions}
    </div>
  );
}

function defaultText(value: unknown, type: ValueType): string {
  if (value === undefined) return '';
  if (type === 'string') return typeof value === 'string' ? value : String(value);
  if (type === 'number') return String(value);
  if (type === 'boolean') return value ? 'true' : 'false';
  const text = formatValue(value);
  return text === 'undefined' ? '' : text;
}

const inputClass =
  'w-full rounded border border-border bg-background px-1.5 py-1 text-[11px] outline-none focus:border-ring';

function VariableForm({
  initial,
  takenKeys,
  onSave,
  onCancel,
}: {
  initial: VariableDef;
  takenKeys: string[];
  onSave: (variable: VariableDef) => void;
  onCancel: () => void;
}) {
  const [key, setKey] = useState(initial.key);
  const [type, setType] = useState<ValueType>(initial.type);
  const [text, setText] = useState(defaultText(initial.defaultValue, initial.type));
  const [description, setDescription] = useState(initial.description ?? '');
  const [error, setError] = useState<string | null>(null);

  const save = () => {
    const trimmed = key.trim();
    if (!trimmed) {
      setError('变量名不能为空');
      return;
    }
    if (takenKeys.includes(trimmed)) {
      setError(`变量 "${trimmed}" 已存在`);
      return;
    }

    let value: unknown;
    if (type === 'number') {
      if (text.trim() === '') value = undefined;
      else {
        value = Number(text);
        if (!Number.isFinite(value as number)) {
          setError('默认值必须是数字');
          return;
        }
      }
    } else if (type === 'boolean') {
      value = text === 'true';
    } else if (type === 'string') {
      value = text;
    } else {
      if (text.trim() === '') {
        value = undefined;
      } else {
        try {
          value = JSON.parse(text);
        } catch {
          if (type === 'any') value = text;
          else {
            setError('默认值必须是合法 JSON');
            return;
          }
        }
      }
    }

    onSave({
      key: trimmed,
      type,
      defaultValue: value,
      description: description.trim() || undefined,
    });
  };

  return (
    <div className="space-y-1.5 rounded border border-border bg-muted/30 p-2">
      <div className="flex items-center gap-1">
        <input
          aria-label="变量名"
          className={inputClass}
          placeholder="变量名"
          value={key}
          onChange={(event) => setKey(event.target.value)}
        />
        <select
          aria-label="变量类型"
          className="w-24 rounded border border-border bg-background px-1 py-1 text-[11px] outline-none focus:border-ring"
          value={type}
          onChange={(event) => setType(event.target.value as ValueType)}
        >
          {VALUE_TYPES.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </select>
      </div>

      {type === 'boolean' ? (
        <select
          aria-label="默认值"
          className={inputClass}
          value={text}
          onChange={(event) => setText(event.target.value)}
        >
          <option value="true">true</option>
          <option value="false">false</option>
        </select>
      ) : type === 'object' || type === 'file' || type === 'any' ? (
        <textarea
          aria-label="默认值"
          className={`${inputClass} font-mono`}
          rows={2}
          placeholder="JSON 或文本"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
      ) : (
        <input
          aria-label="默认值"
          className={inputClass}
          type={type === 'number' ? 'number' : 'text'}
          placeholder="默认值"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
      )}

      <input
        aria-label="描述"
        className={inputClass}
        placeholder="描述（可选）"
        value={description}
        onChange={(event) => setDescription(event.target.value)}
      />

      {error && <p className="text-[10px] text-destructive">{error}</p>}

      <div className="flex justify-end gap-1">
        <button
          type="button"
          className="rounded border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-muted"
          onClick={onCancel}
        >
          取消
        </button>
        <button
          type="button"
          className="flex items-center gap-0.5 rounded bg-primary px-1.5 py-0.5 text-[10px] text-primary-foreground hover:bg-primary/90"
          onClick={save}
        >
          <Check className="size-3" />
          保存
        </button>
      </div>
    </div>
  );
}

/**
 * Shared view of the editor variables: runtime `context.vars`, declared flow
 * variables, and automatic node-output slots. `editable` adds variable CRUD.
 */
export function VariablesPanel({
  onInsert,
  editable = false,
  className,
}: {
  onInsert?: (reference: string) => void;
  editable?: boolean;
  className?: string;
}) {
  const actorRef = useEditorActorRef();
  const doc = useEditorSelector((snapshot) => snapshot.context.doc);
  const lastRun = useEditorSelector((snapshot) => snapshot.context.lastRun);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const runtimeVars = lastRun?.vars ?? {};
  const runtimeEntries = Object.entries(runtimeVars);
  const outputNodes = doc.nodes.filter(
    (node) => node.type !== 'start' && node.type !== 'end',
  );

  const saveVariable = (
    variable: VariableDef,
    originalKey?: string,
  ) => {
    const variables = originalKey
      ? doc.variables.map((item) =>
          item.key === originalKey ? variable : item,
        )
      : [...doc.variables, variable];
    actorRef.send({ type: 'VARIABLES_SET', variables });
    setEditingKey(null);
    setAdding(false);
  };

  const removeVariable = (key: string) => {
    actorRef.send({
      type: 'VARIABLES_SET',
      variables: doc.variables.filter((item) => item.key !== key),
    });
  };

  return (
    <div className={cn('space-y-4', className)}>
      <Section
        title="运行时 vars"
        hint={
          lastRun
            ? `${statusLabel(
                lastRun.status === 'done' && lastRun.outcome === 'failure'
                  ? 'error'
                  : lastRun.status,
              )} · ${new Date(lastRun.at).toLocaleTimeString('zh-CN', {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              })}`
            : undefined
        }
      >
        {runtimeEntries.length === 0 ? (
          <p className="text-[10px] text-muted-foreground">
            {lastRun
              ? '本次运行没有写入任何变量。'
              : '运行流程后，这里显示 context.vars 的实际值。'}
          </p>
        ) : (
          <div className="space-y-0.5">
            {runtimeEntries.map(([key, value]) => (
              <ReferenceRow
                key={key}
                reference={varsReference(key)}
                meta={valueType(value)}
                value={formatValue(value)}
                onInsert={onInsert}
              />
            ))}
          </div>
        )}
      </Section>

      <Section
        title="声明变量"
        hint={`${doc.variables.length} 个`}
        action={
          editable ? (
            <button
              type="button"
              aria-label="添加变量"
              title="添加变量"
              className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              onClick={() => {
                setAdding(true);
                setEditingKey(null);
              }}
            >
              <Plus className="size-3.5" />
            </button>
          ) : undefined
        }
      >
        {doc.variables.length === 0 && !adding ? (
          <p className="text-[10px] text-muted-foreground">
            尚未声明变量。可在表达式中直接使用节点输出。
          </p>
        ) : (
          <div className="space-y-0.5">
            {doc.variables.map((variable) =>
              editingKey === variable.key ? (
                <VariableForm
                  key={variable.key}
                  initial={variable}
                  takenKeys={doc.variables
                    .filter((item) => item.key !== variable.key)
                    .map((item) => item.key)}
                  onSave={(next) => saveVariable(next, variable.key)}
                  onCancel={() => setEditingKey(null)}
                />
              ) : (
                <ReferenceRow
                  key={variable.key}
                  reference={varsReference(variable.key)}
                  meta={variable.type}
                  value={formatValue(variable.defaultValue)}
                  label={variable.description}
                  onInsert={onInsert}
                  actions={
                    editable ? (
                      <div className="flex shrink-0 items-center">
                        <button
                          type="button"
                          aria-label={`编辑变量 ${variable.key}`}
                          title="编辑变量"
                          className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                          onClick={() => {
                            setEditingKey(variable.key);
                            setAdding(false);
                          }}
                        >
                          <Pencil className="size-3" />
                        </button>
                        <button
                          type="button"
                          aria-label={`删除变量 ${variable.key}`}
                          title="删除变量"
                          className="rounded p-0.5 text-destructive hover:bg-destructive/10"
                          onClick={() => removeVariable(variable.key)}
                        >
                          <Trash2 className="size-3" />
                        </button>
                      </div>
                    ) : undefined
                  }
                />
              ),
            )}
            {adding && (
              <VariableForm
                initial={{ key: '', type: 'string', defaultValue: '' }}
                takenKeys={doc.variables.map((item) => item.key)}
                onSave={(next) => saveVariable(next)}
                onCancel={() => setAdding(false)}
              />
            )}
          </div>
        )}
      </Section>

      <Section title="节点输出" hint={`${outputNodes.length} 个`}>
        {outputNodes.length === 0 ? (
          <p className="text-[10px] text-muted-foreground">
            添加任务或子流程节点后，会自动生成 `vars.&lt;nodeId&gt;` 输出。
          </p>
        ) : (
          <div className="max-h-56 space-y-0.5 overflow-y-auto pr-1">
            {outputNodes.map((node) => {
              const value = runtimeVars[node.id];
              return (
                <ReferenceRow
                  key={node.id}
                  reference={varsReference(node.id)}
                  label={`${node.data.label} · ${node.id}`}
                  meta={value === undefined ? '未写入' : valueType(value)}
                  value={value === undefined ? undefined : formatValue(value)}
                  onInsert={onInsert}
                />
              );
            })}
          </div>
        )}
      </Section>
    </div>
  );
}
