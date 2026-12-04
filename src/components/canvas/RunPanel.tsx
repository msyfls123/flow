import { useCallback, useEffect, useRef, useState } from 'react';
import { createActor } from 'xstate';
import { CircleStop, Play, Send, X } from 'lucide-react';
import type { FlowDocument } from '@/core/model';
import type { Diagnostic } from '@/core/validation';
import { compileFlow } from '@/core/compiler';
import { useEditorActorRef, useEditorSelector } from '@/stores';
import { cn } from '@/lib/utils';

interface RunLog {
  id: number;
  at: number;
  kind: 'state' | 'event' | 'status';
  text: string;
}

interface RunSession {
  startedAt: number;
}

interface RunSnapshot {
  status: string;
  value: unknown;
  context: { meta?: { outcome?: string; errorNodeId?: string } } &
    Record<string, unknown>;
}

interface RunActor {
  start: () => unknown;
  stop: () => void;
  send: (event: Record<string, unknown>) => void;
  subscribe: (listener: (snapshot: RunSnapshot) => void) => {
    unsubscribe: () => void;
  };
}

const buttonClass =
  'flex items-center gap-1 rounded border border-border bg-background px-2 py-1 text-[11px] font-medium hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40';

function formatValue(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === undefined) return '—';
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function stateLabel(doc: FlowDocument, id: string): string {
  const node = doc.nodes.find((item) => item.id === id);
  const label = node?.data.label?.trim();
  return label && label !== id ? `${label} (${id})` : id;
}

/** Renders XState state values with node labels, e.g. `审核 (review) / 收集 (collect)`. */
function formatStateValue(value: unknown, doc: FlowDocument): string {
  if (typeof value === 'string') return stateLabel(doc, value);
  if (value == null) return '—';
  if (Array.isArray(value)) {
    return value.map((item) => formatStateValue(item, doc)).join(' | ');
  }
  if (typeof value !== 'object') return String(value);

  return Object.entries(value as Record<string, unknown>)
    .map(([key, child]) => {
      if (typeof child === 'string') {
        return `${stateLabel(doc, key)} / ${stateLabel(doc, child)}`;
      }
      if (child != null && typeof child === 'object') {
        return `${stateLabel(doc, key)} / ${formatStateValue(child, doc)}`;
      }
      return stateLabel(doc, key);
    })
    .join(' | ');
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

function resolveRunVars(
  doc: FlowDocument,
  runVars: Record<string, unknown>,
): Record<string, unknown> {
  const resolved: Record<string, unknown> = {};
  for (const variable of doc.variables) {
    const raw = runVars[variable.key];
    if (raw === undefined) continue;
    if (
      (variable.type === 'object' ||
        variable.type === 'any' ||
        variable.type === 'file') &&
      typeof raw === 'string'
    ) {
      try {
        resolved[variable.key] = JSON.parse(raw);
      } catch {
        resolved[variable.key] = raw;
      }
      continue;
    }
    resolved[variable.key] = raw;
  }
  return resolved;
}

function initialRunVars(doc: FlowDocument): Record<string, unknown> {
  const vars: Record<string, unknown> = {};
  for (const variable of doc.variables) {
    if (variable.defaultValue !== undefined) {
      vars[variable.key] = variable.defaultValue;
    }
  }
  return vars;
}

function waitEventNames(doc: FlowDocument): string[] {
  const names = new Set<string>();
  for (const node of doc.nodes) {
    const execution = node.data.execution;
    if (execution?.kind !== 'wait' || execution.wait.kind === 'delay') continue;
    for (const event of execution.wait.events) {
      if (event.name) names.add(event.name);
    }
  }
  return [...names];
}


export function RunPanel({
  open,
  runRequest,
  onClose,
}: {
  open: boolean;
  runRequest: number;
  onClose: () => void;
}) {
  const doc = useEditorSelector((snapshot) => snapshot.context.doc);
  const editorRef = useEditorActorRef();
  const [session, setSession] = useState<RunSession | null>(null);
  const [snapshot, setSnapshot] = useState<RunSnapshot | null>(null);
  const [logs, setLogs] = useState<RunLog[]>([]);
  const [diagnostics, setDiagnostics] = useState<Diagnostic[] | null>(null);
  const [eventName, setEventName] = useState('');
  const [eventPayload, setEventPayload] = useState('{}');
  const [error, setError] = useState<string | null>(null);
  const [stopped, setStopped] = useState(false);
  const [runVars, setRunVars] = useState<Record<string, unknown>>(() =>
    initialRunVars(doc),
  );
  const actorRef = useRef<RunActor | null>(null);
  const subscriptionRef = useRef<{ unsubscribe: () => void } | null>(null);
  const visitedRef = useRef<string[]>([]);
  const visitedSet = useRef<Set<string>>(new Set());
  const logViewportRef = useRef<HTMLDivElement | null>(null);
  const logId = useRef(0);
  const handledRequest = useRef(0);

  const appendLog = useCallback(
    (kind: RunLog['kind'], text: string) => {
      logId.current += 1;
      const entry: RunLog = {
        id: logId.current,
        at: Date.now(),
        kind,
        text,
      };
      setLogs((current) => [...current.slice(-199), entry]);
    },
    [],
  );

  const stop = useCallback(() => {
    subscriptionRef.current?.unsubscribe();
    subscriptionRef.current = null;
    if (actorRef.current) {
      actorRef.current.stop();
      actorRef.current = null;
    }
    editorRef.send({ type: 'RUN_CLEAR' });
    setSession(null);
    setSnapshot(null);
    setStopped(true);
    appendLog('status', '运行已停止');
  }, [appendLog, editorRef]);

  const start = useCallback(() => {
    subscriptionRef.current?.unsubscribe();
    subscriptionRef.current = null;
    if (actorRef.current) {
      actorRef.current.stop();
      actorRef.current = null;
    }
    editorRef.send({ type: 'RUN_CLEAR' });
    visitedRef.current = [];
    visitedSet.current = new Set();

    const result = compileFlow(doc, {
      initialVars: resolveRunVars(doc, runVars),
      onStateEnter: (nodeId) => {
        if (!visitedSet.current.has(nodeId)) {
          visitedSet.current.add(nodeId);
          visitedRef.current.push(nodeId);
        }
        appendLog('state', `状态 → ${stateLabel(doc, nodeId)}`);
      },
    });
    setDiagnostics(result.diagnostics);
    setError(null);
    setLogs([]);
    setSnapshot(null);
    setStopped(false);

    if (!result.ok || !result.machine) {
      setSession(null);
      setError(
        result.diagnostics.find((item) => item.severity === 'error')?.message ??
          '流程无法编译',
      );
      return;
    }

    // `createActor` eagerly computes the initial macrostep, which can enter
    // several synchronous states. Log the run header before creating it.
    const startedAt = Date.now();
    setSession({ startedAt });
    appendLog('status', `开始运行 · ${new Date(startedAt).toLocaleTimeString()}`);

    const actor = createActor(result.machine) as unknown as RunActor;
    actorRef.current = actor;

    subscriptionRef.current = actor.subscribe((next) => {
      setSnapshot(next);
      const context = next.context as {
        vars?: Record<string, unknown>;
        meta?: { outcome?: string; errorNodeId?: string };
      };
      editorRef.send({
        type: 'RUN_SNAPSHOT',
        status: next.status,
        value: next.value,
        vars: context?.vars ?? {},
        outcome: context?.meta?.outcome,
        errorNodeId: context?.meta?.errorNodeId,
        visited: [...visitedRef.current],
      });
      if (next.status !== 'active') {
        appendLog(
          'status',
          context?.meta?.outcome === 'failure'
            ? '运行失败'
            : `运行${statusLabel(next.status)}`,
        );
      }
    });

    actor.start();
  }, [appendLog, doc, editorRef, runVars]);

  useEffect(() => {
    setRunVars(initialRunVars(doc));
  }, [doc.variables]);

  useEffect(() => {
    const viewport = logViewportRef.current;
    if (viewport) viewport.scrollTop = viewport.scrollHeight;
  }, [logs]);

  useEffect(() => {
    if (runRequest > handledRequest.current) {
      handledRequest.current = runRequest;
      start();
    }
  }, [runRequest, start]);

  useEffect(
    () => () => {
      subscriptionRef.current?.unsubscribe();
      subscriptionRef.current = null;
      if (actorRef.current) {
        actorRef.current.stop();
        actorRef.current = null;
      }
    },
    [],
  );

  if (!open) return null;

  const status = stopped
    ? 'stopped'
    : snapshot?.status === 'done' &&
        snapshot.context.meta?.outcome === 'failure'
      ? 'error'
      : (snapshot?.status ?? (session ? 'active' : undefined));
  const events = waitEventNames(doc);

  const sendEvent = () => {
    if (!actorRef.current) {
      setError('请先运行流程');
      return;
    }
    const name = eventName.trim();
    if (!name) {
      setError('请输入事件名');
      return;
    }
    let payload: Record<string, unknown> = {};
    try {
      const parsed = eventPayload.trim() ? JSON.parse(eventPayload) : {};
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('事件载荷必须是 JSON 对象');
      }
      payload = parsed as Record<string, unknown>;
    } catch (parseError) {
      setError(
        parseError instanceof Error ? parseError.message : '事件载荷不是合法 JSON',
      );
      return;
    }

    // Log before sending: XState processes the event synchronously and the
    // entry hooks can append several state logs during `send`.
    appendLog('event', `↑ ${name} ${formatValue(payload)}`);
    actorRef.current.send({ type: name, ...payload });
    setError(null);
  };

  const errors = (diagnostics ?? []).filter(
    (item) => item.severity === 'error',
  );
  const warnings = (diagnostics ?? []).filter(
    (item) => item.severity === 'warning',
  );

  return (
    <div className="absolute inset-x-2 bottom-2 z-30 flex max-h-[45vh] flex-col rounded-lg border bg-card/95 text-card-foreground shadow-xl backdrop-blur">
      <div className="flex items-center gap-2 border-b px-3 py-2">
        <span className="text-xs font-semibold">运行</span>
        <span
          className={cn(
            'rounded px-1.5 py-0.5 text-[10px] font-medium',
            status === 'done' && 'bg-emerald-500/15 text-emerald-600',
            status === 'active' && 'bg-amber-500/15 text-amber-600',
            (status === 'error' || status === 'stopped') &&
              'bg-destructive/15 text-destructive',
            status === undefined && 'bg-muted text-muted-foreground',
          )}
        >
          {statusLabel(status)}
        </span>
        {snapshot?.context?.meta?.outcome && (
          <span className="text-[10px] text-muted-foreground">
            outcome: {snapshot.context.meta.outcome}
          </span>
        )}
        <span className="text-[10px] text-muted-foreground">
          {logs.filter((item) => item.kind === 'state').length} 个状态
        </span>

        <div className="ml-auto flex items-center gap-1">
          <button type="button" className={buttonClass} onClick={start}>
            <Play className="size-3.5" />
            运行
          </button>
          <button
            type="button"
            className={buttonClass}
            disabled={!session}
            onClick={stop}
          >
            <CircleStop className="size-3.5" />
            停止
          </button>
          <button
            type="button"
            className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label="关闭运行面板"
            title="关闭运行面板"
            onClick={onClose}
          >
            <X className="size-3.5" />
          </button>
        </div>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-[1fr_260px] divide-x">
        <div className="flex min-h-0 flex-col">
          <div className="flex items-center gap-3 border-b px-3 py-1.5 text-[11px] text-muted-foreground">
            <span>
              当前状态：
              <span className="font-mono text-foreground">
                {formatStateValue(snapshot?.value, doc)}
              </span>
            </span>
            {snapshot && (
              <span className="font-mono">
                status: {snapshot.status}
              </span>
            )}
          </div>
          <div
            ref={logViewportRef}
            className="min-h-0 flex-1 space-y-1 overflow-y-auto px-3 py-2 font-mono text-[11px]"
          >
            {logs.length === 0 ? (
              <p className="text-muted-foreground">
                运行流程后，这里会显示状态变化与发送的事件。
              </p>
            ) : (
              logs.map((entry) => (
                <div key={entry.id} className="flex gap-2">
                  <span className="shrink-0 text-muted-foreground">
                    {new Date(entry.at).toLocaleTimeString('zh-CN', {
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })}
                  </span>
                  <span
                    className={cn(
                      entry.kind === 'event' && 'text-blue-600',
                      entry.kind === 'status' && 'text-amber-600',
                    )}
                  >
                    {entry.text}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="flex min-h-0 flex-col gap-2 overflow-y-auto p-3">
          {doc.variables.length > 0 && (
            <details className="rounded border border-border bg-background/60">
              <summary className="cursor-pointer px-2 py-1 text-[10px] font-medium text-muted-foreground">
                运行变量（{doc.variables.length}）
              </summary>
              <div className="space-y-1 border-t px-2 py-1.5">
                {doc.variables.map((variable) => {
                  const value = runVars[variable.key];
                  if (variable.type === 'boolean') {
                    return (
                      <label
                        key={variable.key}
                        className="flex items-center gap-2 text-[10px]"
                      >
                        <input
                          type="checkbox"
                          checked={Boolean(value)}
                          onChange={(event) =>
                            setRunVars((current) => ({
                              ...current,
                              [variable.key]: event.target.checked,
                            }))
                          }
                        />
                        <span className="font-mono">{variable.key}</span>
                      </label>
                    );
                  }
                  if (variable.type === 'number') {
                    return (
                      <label
                        key={variable.key}
                        className="flex items-center gap-2 text-[10px]"
                      >
                        <span className="w-20 shrink-0 truncate font-mono" title={variable.key}>
                          {variable.key}
                        </span>
                        <input
                          type="number"
                          className="min-w-0 flex-1 rounded border border-border bg-background px-1 py-0.5 font-mono text-[10px] outline-none focus:border-ring"
                          value={value === undefined ? '' : Number(value)}
                          onChange={(event) =>
                            setRunVars((current) => ({
                              ...current,
                              [variable.key]:
                                event.target.value === ''
                                  ? undefined
                                  : Number(event.target.value),
                            }))
                          }
                        />
                      </label>
                    );
                  }
                  return (
                    <label
                      key={variable.key}
                      className="flex items-center gap-2 text-[10px]"
                    >
                      <span className="w-20 shrink-0 truncate font-mono" title={variable.key}>
                        {variable.key}
                      </span>
                      <input
                        className="min-w-0 flex-1 rounded border border-border bg-background px-1 py-0.5 font-mono text-[10px] outline-none focus:border-ring"
                        value={
                          typeof value === 'string'
                            ? value
                            : value === undefined
                              ? ''
                              : formatValue(value)
                        }
                        onChange={(event) => {
                          const text = event.target.value;
                          setRunVars((current) => ({
                            ...current,
                            [variable.key]: text,
                          }));
                        }}
                      />
                    </label>
                  );
                })}
              </div>
            </details>
          )}

          <div>
            <div className="mb-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
              发送事件
            </div>
            <div className="flex gap-1">
              <input
                aria-label="事件名"
                className="min-w-0 flex-1 rounded border border-border bg-background px-2 py-1 font-mono text-[11px] outline-none focus:border-ring"
                placeholder="APPROVE"
                value={eventName}
                onChange={(event) => setEventName(event.target.value)}
              />
              <button
                type="button"
                aria-label="发送事件"
                title="发送事件"
                className={buttonClass}
                disabled={!session}
                onClick={sendEvent}
              >
                <Send className="size-3.5" />
              </button>
            </div>
            {events.length > 0 && (
              <div className="mt-1 flex flex-wrap gap-1">
                {events.map((name) => (
                  <button
                    key={name}
                    type="button"
                    className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] hover:bg-muted/70"
                    onClick={() => setEventName(name)}
                  >
                    {name}
                  </button>
                ))}
              </div>
            )}
            <textarea
              aria-label="事件载荷"
              className="mt-1 w-full rounded border border-border bg-background px-2 py-1 font-mono text-[11px] outline-none focus:border-ring"
              rows={3}
              value={eventPayload}
              onChange={(event) => setEventPayload(event.target.value)}
            />
          </div>

          {error && (
            <p className="rounded border border-destructive/40 bg-destructive/10 px-2 py-1 text-[10px] text-destructive">
              {error}
            </p>
          )}

          {errors.length > 0 && (
            <div>
              <div className="mb-1 text-[10px] font-medium text-destructive">
                编译错误（{errors.length}）
              </div>
              <ul className="space-y-1">
                {errors.map((item, index) => (
                  <li key={`${item.code}:${index}`} className="text-[10px] text-destructive">
                    [{item.code}] {item.message}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {warnings.length > 0 && (
            <div>
              <div className="mb-1 text-[10px] font-medium text-amber-600">
                警告（{warnings.length}）
              </div>
              <ul className="space-y-1">
                {warnings.map((item, index) => (
                  <li
                    key={`${item.code}:${index}`}
                    className="text-[10px] text-muted-foreground"
                  >
                    [{item.code}] {item.message}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
