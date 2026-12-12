import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { createActor } from 'xstate';
import {
  Check,
  ChevronDown,
  ChevronRight,
  CircleStop,
  Copy,
  ExternalLink,
  Play,
  Send,
  X,
} from 'lucide-react';
import { JSONTree } from 'react-json-tree';
import type { FlowDocument } from '@/common/model';
import {
  createFileRef,
  fileToDataUrl,
  formatBytes,
  isFileRef,
  isImageRef,
  type FileRef,
} from '@/common/model';
import type { Diagnostic } from '@/common/validation';
import { compileFlow } from '@/common/compiler';
import type { RunStateView, ServerRunStatus } from '@/common/run/types';
import { getFlowRepository } from '@/client/persistence';
import { useEditorActorRef, useEditorSelector } from '@/client/stores';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/client/components/ui/accordion';
import { cn } from '@/client/lib/utils';
import {
  isExpandableValue,
  stringifyForCopy,
  toTreeValue,
} from '@/client/lib/runValue';
import { RunStatusIcon } from './RunStatusIcon';

interface RunLog {
  id: number;
  at: number;
  kind: 'state' | 'event' | 'status' | 'error';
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

const valueActionClass =
  'flex size-7 shrink-0 items-center justify-center rounded-md border border-border bg-background text-muted-foreground shadow-sm transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30';

function formatValue(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === undefined) return '—';
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function valueType(value: unknown): string {
  if (isFileRef(value)) return 'file';
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

/** JSON tree theme tuned for the light editor surface. */
const jsonTreeTheme = {
  scheme: 'flow',
  author: 'flow',
  base00: 'transparent',
  base01: '#f4f4f5',
  base02: '#d4d4d8',
  base03: '#a1a1aa',
  base04: '#71717a',
  base05: '#52525b',
  base06: '#3f3f46',
  base07: '#18181b',
  base08: '#dc2626',
  base09: '#b45309',
  base0A: '#b45309',
  base0B: '#047857',
  base0C: '#0891b2',
  base0D: '#2563eb',
  base0E: '#7c3aed',
  base0F: '#be185d',
};

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the legacy path (e.g. insecure LAN origins).
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.focus();
    area.select();
    area.setSelectionRange(0, area.value.length);
    const copied = document.execCommand('copy');
    document.body.removeChild(area);
    return copied;
  } catch {
    return false;
  }
}

function CopyValueButton({ value, label }: { value: unknown; label: string }) {
  const [result, setResult] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timerRef = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  const copy = async () => {
    const ok = await copyText(stringifyForCopy(value));
    setResult(ok ? 'copied' : 'failed');
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setResult('idle'), 1500);
  };

  return (
    <button
      type="button"
      aria-label={`复制 ${label} 的值`}
      title={
        result === 'copied'
          ? '已复制'
          : result === 'failed'
            ? '复制失败'
            : '复制值'
      }
      className={cn(
        valueActionClass,
        result === 'copied' &&
          'border-emerald-500/60 bg-emerald-500/10 text-emerald-600 hover:bg-emerald-500/15 hover:text-emerald-600',
        result === 'failed' &&
          'border-destructive/60 bg-destructive/10 text-destructive hover:bg-destructive/15 hover:text-destructive',
      )}
      onClick={copy}
    >
      {result === 'copied' ? (
        <Check className="size-4" />
      ) : (
        <Copy className="size-4" />
      )}
    </button>
  );
}

/** Finds `FileRef`s nested inside runtime values (e.g. `http.request.file`). */
function collectFileRefs(value: unknown, depth = 0): FileRef[] {
  if (depth > 6) return [];
  if (isFileRef(value)) return [value];
  if (Array.isArray(value)) {
    return value.flatMap((item) => collectFileRefs(item, depth + 1));
  }
  if (value && typeof value === 'object') {
    return Object.values(value as Record<string, unknown>).flatMap((item) =>
      collectFileRefs(item, depth + 1),
    );
  }
  return [];
}

async function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('读取文件失败'));
    reader.readAsDataURL(file);
  });
}

async function uploadFlowFile(flowId: string, file: File): Promise<FileRef> {
  const form = new FormData();
  form.append('file', file);
  const response = await fetch(
    `/api/flows/${encodeURIComponent(flowId)}/assets`,
    { method: 'POST', body: form },
  );
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as {
      error?: { message?: string };
    } | null;
    throw new Error(body?.error?.message ?? '上传文件失败');
  }
  return (await response.json()) as FileRef;
}

function RuntimeFile({ file }: { file: FileRef }) {
  const proxy = file.key
    ? `/api/runs/assets?key=${encodeURIComponent(file.key)}`
    : undefined;
  const [src, setSrc] = useState<string | undefined>(
    file.dataUrl ?? proxy ?? file.url,
  );

  useEffect(() => {
    let cancelled = false;
    if (file.dataUrl) {
      setSrc(file.dataUrl);
    } else if (file.file) {
      void fileToDataUrl(file.file)
        .then((url) => {
          if (!cancelled) setSrc(url);
        })
        .catch(() => undefined);
    }
    return () => {
      cancelled = true;
    };
  }, [file]);

  const lost = !src && Boolean(file.transient);

  return (
    <div className="mt-0.5 space-y-0.5">
      {isImageRef(file) && src && (
        <a href={src} target="_blank" rel="noreferrer" title={file.filename}>
          <img
            src={src}
            alt={file.filename}
            className="max-h-16 rounded border border-border object-contain"
          />
        </a>
      )}
      <div className="flex items-center gap-1">
        <span
          className="min-w-0 truncate font-mono text-foreground/80"
          title={file.key ?? file.filename}
        >
          {file.filename}
        </span>
        <span className="shrink-0 text-[9px] text-muted-foreground">
          {formatBytes(file.size)}
        </span>
        {src && (
          <a
            href={src}
            download={file.filename}
            target="_blank"
            rel="noreferrer"
            className="shrink-0 text-[9px] text-blue-600 hover:underline"
          >
            下载
          </a>
        )}
      </div>
      {lost && (
        <p className="text-[9px] text-amber-600">
          临时文件（未落盘），DO 回收后数据无法恢复。
        </p>
      )}
    </div>
  );
}

function RuntimeValue({
  value,
  label = '变量',
}: {
  value: unknown;
  label?: string;
}) {
  const files = collectFileRefs(value);
  const [expanded, setExpanded] = useState(false);
  const expandable = isExpandableValue(value);
  return (
    <div>
      {!isFileRef(value) && (
        <div className="flex items-start gap-1">
          <div
            className="min-w-0 flex-1 truncate font-mono text-foreground/80"
            title={formatValue(value)}
          >
            {formatValue(value)}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <CopyValueButton value={value} label={label} />
            {expandable && (
              <button
                type="button"
                aria-label={
                  expanded ? `收起 ${label} 的 JSON` : `展开 ${label} 的 JSON`
                }
                aria-expanded={expanded}
                title={expanded ? '收起 JSON' : '展开 JSON'}
                className={cn(
                  valueActionClass,
                  expanded && 'bg-muted text-foreground',
                )}
                onClick={() => setExpanded((current) => !current)}
              >
                {expanded ? (
                  <ChevronDown className="size-4" />
                ) : (
                  <ChevronRight className="size-4" />
                )}
              </button>
            )}
          </div>
        </div>
      )}
      {expanded && expandable && (
        <div className="mt-1 max-h-72 overflow-auto rounded border border-border bg-background p-2 font-mono text-[11px] leading-relaxed">
          <JSONTree
            data={toTreeValue(value)}
            theme={jsonTreeTheme}
            invertTheme={false}
            hideRoot
          />
        </div>
      )}
      {files.map((file, index) => (
        <RuntimeFile
          key={`${file.key ?? file.url ?? file.filename}:${index}`}
          file={file}
        />
      ))}
    </div>
  );
}

function RunFileField({
  variable,
  value,
  cloud,
  flowId,
  onChange,
}: {
  variable: { key: string };
  value: unknown;
  cloud: boolean;
  flowId: string;
  onChange: (value: unknown) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = isFileRef(value) ? value : null;

  const pick = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      if (cloud) {
        onChange(await uploadFlowFile(flowId, file));
      } else {
        onChange(
          createFileRef({
            filename: file.name,
            mime: file.type || 'application/octet-stream',
            size: file.size,
            dataUrl: await readFileAsDataUrl(file),
          }),
        );
      }
    } catch (uploadError) {
      setError(
        uploadError instanceof Error ? uploadError.message : '上传文件失败',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-0.5 text-[10px]">
      <div className="flex items-center gap-2">
        <span className="w-20 shrink-0 truncate font-mono" title={variable.key}>
          {variable.key}
        </span>
        <input
          type="file"
          aria-label={`上传 ${variable.key}`}
          className="min-w-0 flex-1 text-[10px] file:mr-1 file:rounded file:border file:border-border file:bg-background file:px-1 file:py-0.5 file:text-[10px]"
          disabled={busy}
          onChange={pick}
        />
      </div>
      {current && (
        <div className="pl-20 text-[9px] text-muted-foreground">
          {current.filename} · {formatBytes(current.size)}
        </div>
      )}
      {error && <div className="pl-20 text-[9px] text-destructive">{error}</div>}
    </div>
  );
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
      // Generated regions from XState parallel states are not flow nodes; show
      // the active branch states without the internal region key.
      if (!doc.nodes.some((node) => node.id === key)) {
        return formatStateValue(child, doc);
      }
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
    case 'waiting':
      return '等待中';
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

function cloudSnapshotStatus(status: ServerRunStatus): string {
  switch (status) {
    case 'running':
    case 'pending':
      return 'active';
    case 'waiting':
      return 'waiting';
    case 'succeeded':
      return 'done';
    case 'failed':
    case 'timed_out':
      return 'error';
    case 'cancelled':
      return 'stopped';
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
  attachRunId,
  onClose,
  variant = 'floating',
}: {
  open: boolean;
  runRequest: number;
  attachRunId?: string | null;
  onClose: () => void;
  variant?: 'floating' | 'embedded';
}) {
  const doc = useEditorSelector((snapshot) => snapshot.context.doc);
  const editorRef = useEditorActorRef();
  const cloud = getFlowRepository().mode === 'cloud';
  const [cloudRunId, setCloudRunId] = useState<string | null>(null);
  const [cloudState, setCloudState] = useState<RunStateView | null>(null);
  const [session, setSession] = useState<RunSession | null>(null);
  const [snapshot, setSnapshot] = useState<RunSnapshot | null>(null);
  const [logs, setLogs] = useState<RunLog[]>([]);
  const [diagnostics, setDiagnostics] = useState<Diagnostic[] | null>(null);
  const [eventName, setEventName] = useState('');
  const [eventPayload, setEventPayload] = useState('{}');
  const [error, setError] = useState<string | null>(null);
  const [stopped, setStopped] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [runVars, setRunVars] = useState<Record<string, unknown>>(() =>
    initialRunVars(doc),
  );
  const actorRef = useRef<RunActor | null>(null);
  const subscriptionRef = useRef<{ unsubscribe: () => void } | null>(null);
  const visitedRef = useRef<string[]>([]);
  const visitedSet = useRef<Set<string>>(new Set());
  // True while the panel is showing a run attached from history (not started
  // here); starting a new run must not cancel that historical run.
  const attachedRef = useRef(false);
  const logViewportRef = useRef<HTMLDivElement | null>(null);
  const logId = useRef(0);
  const handledRequest = useRef(0);
  const openRef = useRef(open);
  openRef.current = open;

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

  const applyCloudState = useCallback(
    (state: RunStateView) => {
      // Ignore responses that arrive after the panel was closed so the
      // cleared run highlight cannot be re-applied in the background.
      if (!openRef.current) return;
      setCloudState(state);
      setSession({ startedAt: state.startedAt });
      setSnapshot({
        status: cloudSnapshotStatus(state.status),
        value: state.value,
        context: {
          vars: state.vars,
          meta: {
            outcome: state.outcome,
            errorNodeId: state.errorNodeId,
          },
        },
      });
      setLogs(
        state.events.map((event) => ({
          id: event.seq,
          at: event.at,
          kind:
            event.type === 'state'
              ? 'state'
              : event.type === 'event'
                ? 'event'
                : event.type === 'error'
                  ? 'error'
                  : 'status',
          text: event.text,
        })),
      );
      editorRef.send({
        type: 'RUN_SNAPSHOT',
        // Map server statuses onto the editor's canonical run statuses so the
        // node highlight and VariablesPanel behave the same in both modes.
        status: cloudSnapshotStatus(state.status),
        value: state.value,
        vars: state.vars,
        outcome: state.outcome,
        errorNodeId: state.errorNodeId,
        visited: state.visited,
      });
    },
    [editorRef],
  );

  const stop = useCallback(() => {
    if (cloudRunId) {
      void fetch(`/api/runs/${cloudRunId}/cancel`, {
        method: 'POST',
      }).catch(() => undefined);
      attachedRef.current = false;
      setCloudRunId(null);
      setCloudState(null);
      editorRef.send({ type: 'RUN_CLEAR' });
      setSession(null);
      setSnapshot(null);
      setStopped(true);
      appendLog('status', '运行已停止');
      return;
    }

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
  }, [appendLog, cloudRunId, editorRef]);

  const startCloud = useCallback(async () => {
    // Only cancel the run if this panel started it. An attached historical run
    // should keep running server-side when a new run is started.
    if (cloudRunId && !attachedRef.current) {
      void fetch(`/api/runs/${cloudRunId}/cancel`, {
        method: 'POST',
      }).catch(() => undefined);
    }
    attachedRef.current = false;
    setCloudRunId(null);
    setCloudState(null);
    setError(null);
    setLogs([]);
    setSnapshot(null);
    setStopped(false);
    editorRef.send({ type: 'RUN_CLEAR' });

    const result = compileFlow(doc, {
      mode: 'cloud',
      initialVars: resolveRunVars(doc, runVars),
    });
    setDiagnostics(result.diagnostics);
    if (!result.ok || !result.machine) {
      setSession(null);
      setError(
        result.diagnostics.find((item) => item.severity === 'error')?.message ??
          '流程无法编译',
      );
      return;
    }

    try {
      const response = await fetch('/api/runs', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          flowId: doc.id,
          // Send the in-editor document so a run reflects the latest edits even
          // if the autosave chunk has not been flushed yet.
          doc,
          baseVersion: doc.version,
          vars: resolveRunVars(doc, runVars),
        }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setSession(null);
        setError(body?.error?.message ?? '启动运行失败');
        return;
      }
      const state = (await response.json()) as RunStateView;
      applyCloudState(state);
      if (
        !['succeeded', 'failed', 'cancelled', 'timed_out'].includes(
          state.status,
        )
      ) {
        setCloudRunId(state.id);
      }
    } catch (startError) {
      setSession(null);
      setError(
        startError instanceof Error ? startError.message : '启动运行失败',
      );
    }
  }, [applyCloudState, cloudRunId, doc, editorRef, runVars]);

  const start = useCallback(() => {
    if (cloud) {
      void startCloud();
      return;
    }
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
      mode: 'demo',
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
      if (!openRef.current) return;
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
  }, [appendLog, cloud, doc, editorRef, runVars, startCloud]);

  useEffect(() => {
    const update = () => setHidden(document.hidden);
    update();
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, []);

  const cloudWaiting = cloudState?.status === 'waiting';

  useEffect(() => {
    // No polling while the panel is closed, the run is terminal, or the tab is
    // in the background. `waiting` runs poll slowly because approvals usually
    // take minutes; active runs poll quickly.
    if (!open || !cloudRunId || hidden) return;
    let cancelled = false;
    let inFlight = false;
    const interval = cloudWaiting ? 5000 : 1000;

    const load = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const response = await fetch(`/api/runs/${cloudRunId}`);
        if (!response.ok) {
          const body = (await response.json().catch(() => null)) as {
            error?: { message?: string };
          } | null;
          throw new Error(body?.error?.message ?? '读取运行失败');
        }
        const state = (await response.json()) as RunStateView;
        if (cancelled) return;
        applyCloudState(state);
        if (
          ['succeeded', 'failed', 'cancelled', 'timed_out'].includes(
            state.status,
          )
        ) {
          setCloudRunId(null);
        }
      } catch (pollError) {
        if (!cancelled) {
          setError(
            pollError instanceof Error ? pollError.message : '读取运行失败',
          );
        }
      } finally {
        inFlight = false;
      }
    };

    void load();
    const timer = window.setInterval(() => {
      void load();
    }, interval);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [applyCloudState, cloudRunId, cloudWaiting, hidden, open]);


  useEffect(() => {
    setRunVars(initialRunVars(doc));
    // `doc.variables` identity changes only when the variable schema changes.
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

  // Attach to an existing cloud run (from run history) instead of starting a
  // new one. Setting `cloudRunId` lets the polling effect load its live state.
  useEffect(() => {
    if (!open || !attachRunId) return;
    attachedRef.current = true;
    setCloudRunId(attachRunId);
    setCloudState(null);
    setSession(null);
    setSnapshot(null);
    setStopped(false);
    setError(null);
    setLogs([]);
    editorRef.send({ type: 'RUN_CLEAR' });
  }, [attachRunId, open, editorRef]);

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

  // Closing the panel exits run mode. Local runs live in this component, so
  // stop them and reset the view; cloud runs keep running server-side and
  // resume polling when the panel is reopened.
  const wasOpen = useRef(open);
  useEffect(() => {
    if (open) {
      wasOpen.current = true;
      return;
    }
    if (!wasOpen.current) return;
    wasOpen.current = false;
    if (cloud) return;
    subscriptionRef.current?.unsubscribe();
    subscriptionRef.current = null;
    if (actorRef.current) {
      actorRef.current.stop();
      actorRef.current = null;
    }
    setSession(null);
    setSnapshot(null);
    setStopped(false);
  }, [cloud, open]);

  if (!open) return null;

  const status = stopped
    ? 'stopped'
    : snapshot?.status === 'done' &&
        snapshot.context.meta?.outcome === 'failure'
      ? 'error'
      : (snapshot?.status ?? (session ? 'active' : undefined));
  const events = cloud
    ? [...new Set((cloudState?.waitingEvents ?? []).map((item) => item.name))]
    : waitEventNames(doc);
  const canRun = cloud ? Boolean(cloudRunId) : Boolean(session);
  const runtimeEntries = Object.entries(
    (snapshot?.context?.vars as Record<string, unknown> | undefined) ?? {},
  );
  const outcome = snapshot?.context?.meta?.outcome;
  const runId = cloud ? cloudState?.id : undefined;
  const stateCount = logs.filter((item) => item.kind === 'state').length;
  const hasDetails = Boolean(runId || outcome);

  const sendEvent = async () => {
    const name = eventName.trim();
    if (!name) {
      setError('请输入事件名');
      return;
    }
    if (!canRun) {
      setError('请先运行流程');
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

    if (cloud) {
      if (!cloudRunId) return;
      try {
        const response = await fetch(`/api/runs/${cloudRunId}/events`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            type: name,
            payload,
            eventId: crypto.randomUUID(),
          }),
        });
        const body = (await response.json().catch(() => null)) as
          | RunStateView
          | {
              error?: { message?: string; details?: { state?: RunStateView } };
            }
          | null;
        if (!response.ok) {
          const failure = body as {
            error?: { message?: string; details?: { state?: RunStateView } };
          } | null;
          if (failure?.error?.details?.state) {
            applyCloudState(failure.error.details.state);
          }
          setError(failure?.error?.message ?? '发送事件失败');
          return;
        }
        applyCloudState(body as RunStateView);
        setError(null);
      } catch (sendError) {
        setError(
          sendError instanceof Error ? sendError.message : '发送事件失败',
        );
      }
      return;
    }

    if (!actorRef.current) return;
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
    <div
      className={cn(
        'flex flex-col bg-card/95 text-card-foreground',
        variant === 'floating'
          ? 'absolute inset-x-2 bottom-2 z-30 max-h-[45vh] rounded-lg border shadow-xl backdrop-blur'
          : 'w-full',
      )}
    >
      <div
        className={cn(
          'flex items-center gap-2 border-b px-3 py-2',
          variant === 'embedded' &&
            'sticky top-0 z-10 flex-wrap bg-card backdrop-blur',
        )}
      >
        <span className="text-xs font-semibold">运行</span>
        <span
          className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
          title="当前编辑器的运行模式"
        >
          mode: {cloud ? 'cloud' : 'demo'}
        </span>
        <span
          className={cn(
            'inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium',
            status === 'done' && 'bg-emerald-500/15 text-emerald-600',
            status === 'active' && 'bg-amber-500/15 text-amber-600',
            (status === 'error' || status === 'stopped') &&
              'bg-destructive/15 text-destructive',
            status === 'waiting' && 'bg-blue-500/15 text-blue-600',
            status === undefined && 'bg-muted text-muted-foreground',
          )}
        >
          <RunStatusIcon status={status} />
          {statusLabel(status)}
        </span>
        <span className="text-[10px] text-muted-foreground">
          {stateCount} 个状态
        </span>

        <div className="ml-auto flex items-center gap-1">
          <button type="button" className={buttonClass} onClick={start}>
            <Play className="size-3.5" />
            运行
          </button>
          <button
            type="button"
            className={buttonClass}
            disabled={!canRun}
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

      {hasDetails && (
        <Accordion className="border-b px-3">
          <AccordionItem value="details">
            <AccordionTrigger className="py-1">运行详情</AccordionTrigger>
            <AccordionContent>
              <dl className="space-y-1">
                {runId && (
                  <div className="flex gap-2">
                    <dt className="w-14 shrink-0 text-muted-foreground">
                      run id
                    </dt>
                    <dd
                      className="min-w-0 select-all truncate font-mono"
                      title={`运行 ID：${runId}`}
                    >
                      {runId}
                    </dd>
                  </div>
                )}
                {outcome && (
                  <div className="flex gap-2">
                    <dt className="w-14 shrink-0 text-muted-foreground">
                      outcome
                    </dt>
                    <dd className="font-mono">{outcome}</dd>
                  </div>
                )}
              </dl>
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      )}

      <div
        className={cn(
          'min-h-0 flex-1',
          variant === 'embedded'
            ? 'flex flex-col divide-y'
            : 'grid grid-cols-[1fr_320px] divide-x',
        )}
      >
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
            className={cn(
              'min-h-0 flex-1 space-y-1 overflow-y-auto px-3 py-2 font-mono text-[11px]',
              variant === 'embedded' && 'max-h-none flex-none',
            )}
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
                      entry.kind === 'error' && 'text-destructive',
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
          <div>
            <div className="mb-1 flex items-center justify-between text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
              <span>运行时变量</span>
              <span>{runtimeEntries.length}</span>
            </div>
            {runtimeEntries.length === 0 ? (
              <p className="text-[10px] text-muted-foreground">
                运行后这里显示实际写入的 vars。
              </p>
            ) : (
              <div className="lg:max-h-64 space-y-1 overflow-y-auto rounded border border-border bg-background/60 p-1.5">
                {runtimeEntries.map(([key, value]) => (
                  <div
                    key={key}
                    className="min-w-0 rounded px-1.5 py-1 text-[11px] hover:bg-muted/60"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className="min-w-0 truncate font-mono text-foreground"
                        title={key}
                      >
                        {key}
                      </span>
                      <span className="shrink-0 text-[10px] text-muted-foreground">
                        {valueType(value)}
                      </span>
                    </div>
                    <RuntimeValue value={value} label={key} />
                  </div>
                ))}
              </div>
            )}
          </div>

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
                  if (variable.type === 'file') {
                    return (
                      <RunFileField
                        key={variable.key}
                        variable={variable}
                        value={value}
                        cloud={cloud}
                        flowId={doc.id}
                        onChange={(next) =>
                          setRunVars((current) => ({
                            ...current,
                            [variable.key]: next,
                          }))
                        }
                      />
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

          {cloud && cloudState && cloudState.approvals.length > 0 && (
            <div>
              <div className="mb-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                待审批（{cloudState.approvals.length}）
              </div>
              <ul className="space-y-1">
                {cloudState.approvals.map((approval) => (
                  <li
                    key={`${approval.nodeId}:${approval.eventName}`}
                    className="rounded border border-border bg-background px-2 py-1"
                  >
                    <div className="flex items-center justify-between gap-2 text-[10px]">
                      <span
                        className="truncate font-medium"
                        title={approval.nodeId}
                      >
                        {stateLabel(doc, approval.nodeId)}
                      </span>
                      <span className="shrink-0 font-mono text-muted-foreground">
                        {approval.eventName}
                      </span>
                    </div>
                    <a
                      href={approval.url}
                      target="_blank"
                      rel="noreferrer"
                      title="打开审批链接"
                      className="mt-1 inline-flex items-center gap-1 text-[10px] text-blue-600 hover:underline"
                    >
                      <ExternalLink className="size-3" />
                      打开审批链接
                    </a>
                  </li>
                ))}
              </ul>
            </div>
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
                disabled={!canRun}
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

          {cloud && cloudState?.error?.message && (
            <p className="rounded border border-destructive/40 bg-destructive/10 px-2 py-1 text-[10px] text-destructive">
              {cloudState.error.message}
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
