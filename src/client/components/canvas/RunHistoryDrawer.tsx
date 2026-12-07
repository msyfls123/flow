import { useCallback, useState } from 'react';
import { ChevronLeft, History, Play, RefreshCw } from 'lucide-react';
import type {
  RunIndexDetail,
  RunIndexItem,
  RunIndexPage,
} from '@/common/run/history';
import type { RunStateView, ServerRunStatus } from '@/common/run/types';
import { getFlowRepository } from '@/client/persistence';
import { useEditorSelector } from '@/client/stores';
import { cn } from '@/client/lib/utils';
import { RunStatusIcon } from './RunStatusIcon';
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
} from '@/client/components/ui/drawer';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/client/components/ui/table';

const iconButtonClass =
  'flex size-7 items-center justify-center rounded border border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40';

const STATUS_LABEL: Record<ServerRunStatus, string> = {
  pending: '等待中',
  running: '运行中',
  waiting: '等待中',
  succeeded: '成功',
  failed: '失败',
  cancelled: '已取消',
  timed_out: '超时',
};

function statusClass(status: ServerRunStatus): string {
  switch (status) {
    case 'succeeded':
      return 'bg-emerald-500/15 text-emerald-600';
    case 'failed':
    case 'timed_out':
      return 'bg-destructive/15 text-destructive';
    case 'running':
      return 'bg-amber-500/15 text-amber-600';
    case 'waiting':
    case 'pending':
      return 'bg-blue-500/15 text-blue-600';
    default:
      return 'bg-muted text-muted-foreground';
  }
}

function isLiveStatus(status: ServerRunStatus): boolean {
  return status === 'pending' || status === 'running' || status === 'waiting';
}

function formatDate(timestamp?: number): string {
  if (!timestamp) return '—';
  return new Date(timestamp).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function formatDuration(start?: number, end?: number): string {
  if (!start) return '—';
  const ms = Math.max(0, (end ?? Date.now()) - start);
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  return `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`;
}

function formatValue(value: unknown): string {
  if (value === undefined) return '—';
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function valueType(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as {
      error?: { message?: string };
    } | null;
    throw new Error(body?.error?.message ?? '请求失败');
  }
  return (await response.json()) as T;
}

export function RunHistoryButton({
  onOpenRun,
}: {
  onOpenRun: (runId: string) => void;
}) {
  const cloud = getFlowRepository().mode === 'cloud';
  const doc = useEditorSelector((snapshot) => snapshot.context.doc);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<RunIndexItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | undefined>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<RunIndexItem | null>(null);
  const [detail, setDetail] = useState<RunIndexDetail | null>(null);
  const [live, setLive] = useState<RunStateView | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const loadPage = useCallback(
    async (cursor?: string, append = false) => {
      if (!doc.id) return;
      setLoading(true);
      setError(null);
      try {
        const query = new URLSearchParams({ limit: '20' });
        if (cursor) query.set('cursor', cursor);
        const page = await fetchJson<RunIndexPage>(
          `/api/flows/${encodeURIComponent(doc.id)}/runs?${query.toString()}`,
        );
        setItems((current) =>
          append ? [...current, ...page.items] : page.items,
        );
        setNextCursor(page.nextCursor);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : '读取运行历史失败');
      } finally {
        setLoading(false);
      }
    },
    [doc.id],
  );

  const changeOpen = (next: boolean) => {
    setOpen(next);
    if (next) {
      setItems([]);
      setNextCursor(undefined);
      setSelected(null);
      setDetail(null);
      setLive(null);
      setError(null);
      void loadPage();
    }
  };

  const selectRun = async (item: RunIndexItem) => {
    setSelected(item);
    setDetail(null);
    setLive(null);
    setDetailLoading(true);
    setError(null);
    try {
      const run = await fetchJson<RunIndexDetail>(
        `/api/flows/${encodeURIComponent(doc.id)}/runs/${encodeURIComponent(item.runId)}`,
      );
      setDetail(run);
      if (item.status === 'running' || item.status === 'waiting') {
        try {
          setLive(await fetchJson<RunStateView>(`/api/runs/${item.runId}`));
        } catch {
          // Live state may be gone; the stored summary is still useful.
        }
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '读取运行详情失败');
    } finally {
      setDetailLoading(false);
    }
  };

  const openInRunPanel = (runId: string) => {
    onOpenRun(runId);
    changeOpen(false);
  };

  if (!cloud) return null;

  const status = live?.status ?? detail?.status ?? selected?.status;
  const startedAt =
    detail?.startedAt ?? live?.startedAt ?? selected?.startedAt;
  const finishedAt = detail?.finishedAt ?? live?.finishedAt;
  const endNode =
    detail?.endNodeLabel ??
    detail?.endNodeId ??
    selected?.endNodeLabel ??
    selected?.endNodeId;
  const vars = detail?.vars ?? live?.vars;
  const varsTruncated = detail?.varsTruncated;
  const runError = detail?.error ?? live?.error?.message;

  const nodeLabel = (id: string) => {
    const node = doc.nodes.find((item) => item.id === id);
    return node?.data.label?.trim() || id;
  };

  return (
    <>
      <button
        type="button"
        className={iconButtonClass}
        aria-label="运行历史"
        title="运行历史"
        onClick={() => changeOpen(true)}
      >
        <History className="size-3.5" />
      </button>

      <Drawer open={open} onOpenChange={changeOpen}>
        <DrawerContent>
          <DrawerHeader>
            <div>
              <DrawerTitle>{selected ? '运行详情' : '运行历史'}</DrawerTitle>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {selected ? selected.runId : '按开始时间倒序，每次 20 条'}
              </p>
            </div>
            <div className="flex items-center gap-1">
              {selected && (
                <button
                  type="button"
                  className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                  aria-label="返回列表"
                  title="返回列表"
                  onClick={() => {
                    setSelected(null);
                    setDetail(null);
                    setLive(null);
                  }}
                >
                  <ChevronLeft className="size-4" />
                </button>
              )}
              <DrawerClose aria-label="关闭运行历史" />
            </div>
          </DrawerHeader>

          <div className="min-h-0 flex-1 overflow-y-auto p-3 text-[11px]">
            {error && (
              <p className="mb-2 rounded border border-destructive/40 bg-destructive/10 px-2 py-1 text-destructive">
                {error}
              </p>
            )}

            {!selected ? (
              <div className="space-y-2">
                {items.length === 0 && !loading && (
                  <p className="text-muted-foreground">暂无运行记录。</p>
                )}
                {items.map((item) => (
                  <div
                    key={item.runId}
                    className="flex items-stretch overflow-hidden rounded border border-border bg-card"
                  >
                    <button
                      type="button"
                      className="min-w-0 flex-1 px-2 py-1.5 text-left hover:bg-muted/60"
                      onClick={() => void selectRun(item)}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={cn(
                            'inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium',
                            statusClass(item.status),
                          )}
                        >
                          <RunStatusIcon status={item.status} />
                          {STATUS_LABEL[item.status]}
                        </span>
                        <span className="shrink-0 font-mono text-[9px] text-muted-foreground">
                          {formatDuration(item.startedAt, item.finishedAt)}
                        </span>
                      </div>
                      <div className="mt-1 flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
                        <span>{formatDate(item.startedAt)}</span>
                        <span className="truncate">
                          {item.endNodeLabel ?? item.endNodeId ?? '—'}
                        </span>
                      </div>
                    </button>
                    {isLiveStatus(item.status) && (
                      <button
                        type="button"
                        className="flex w-8 shrink-0 items-center justify-center border-l border-border text-muted-foreground hover:bg-muted hover:text-foreground"
                        aria-label="在运行面板中查看"
                        title="在运行面板中查看"
                        onClick={() => openInRunPanel(item.runId)}
                      >
                        <Play className="size-3.5" />
                      </button>
                    )}
                  </div>
                ))}
                {nextCursor && (
                  <button
                    type="button"
                    className="flex w-full items-center justify-center gap-1 rounded border border-dashed border-border py-1.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
                    disabled={loading}
                    onClick={() => void loadPage(nextCursor, true)}
                  >
                    <RefreshCw className={cn('size-3', loading && 'animate-spin')} />
                    加载更多
                  </button>
                )}
                {loading && items.length === 0 && (
                  <p className="text-muted-foreground">读取中…</p>
                )}
              </div>
            ) : detailLoading && !detail ? (
              <p className="text-muted-foreground">读取中…</p>
            ) : (
              <div className="space-y-3">
                {status && (
                  <div className="flex items-center gap-2">
                    <span
                      className={cn(
                        'inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium',
                        statusClass(status),
                      )}
                    >
                      <RunStatusIcon status={status} />
                      {STATUS_LABEL[status]}
                    </span>
                    {live && (
                      <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-600">
                        实时
                      </span>
                    )}
                    {varsTruncated && (
                      <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                        变量已截断
                      </span>
                    )}
                    {isLiveStatus(status) && (
                      <button
                        type="button"
                        className="ml-auto flex items-center gap-1 rounded border border-border px-2 py-0.5 text-[10px] text-muted-foreground hover:bg-muted hover:text-foreground"
                        onClick={() => openInRunPanel(selected.runId)}
                      >
                        <Play className="size-3" />
                        在运行面板中查看
                      </button>
                    )}
                  </div>
                )}

                <dl className="grid grid-cols-[96px_1fr] gap-x-2 gap-y-1">
                  <dt className="text-muted-foreground">开始时间</dt>
                  <dd>{formatDate(startedAt)}</dd>
                  <dt className="text-muted-foreground">结束时间</dt>
                  <dd>{finishedAt ? formatDate(finishedAt) : '—'}</dd>
                  <dt className="text-muted-foreground">耗时</dt>
                  <dd>{formatDuration(startedAt, finishedAt)}</dd>
                  <dt className="text-muted-foreground">最终节点</dt>
                  <dd>{endNode ?? '—'}</dd>
                  {live && (live.status === 'running' || live.status === 'waiting') && (
                    <>
                      <dt className="text-muted-foreground">当前节点</dt>
                      <dd>
                        {live.currentNodeIds.length > 0
                          ? live.currentNodeIds.map(nodeLabel).join(' / ')
                          : '—'}
                      </dd>
                    </>
                  )}
                  {runError && (
                    <>
                      <dt className="text-muted-foreground">错误</dt>
                      <dd className="text-destructive">{runError}</dd>
                    </>
                  )}
                </dl>

                <div>
                  <div className="mb-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                    最终变量
                  </div>
                  {!vars || Object.keys(vars).length === 0 ? (
                    <p className="text-[10px] text-muted-foreground">
                      {varsTruncated
                        ? '变量过大，未保存到历史记录。'
                        : '没有写入变量。'}
                    </p>
                  ) : (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>变量</TableHead>
                          <TableHead>类型</TableHead>
                          <TableHead>值</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {Object.entries(vars).map(([key, value]) => (
                          <TableRow key={key}>
                            <TableCell className="font-mono text-[10px]">
                              {key}
                            </TableCell>
                            <TableCell className="text-muted-foreground">
                              {valueType(value)}
                            </TableCell>
                            <TableCell
                              className="max-w-[200px] truncate font-mono text-[10px]"
                              title={formatValue(value)}
                            >
                              {formatValue(value)}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  )}
                </div>
              </div>
            )}
          </div>
        </DrawerContent>
      </Drawer>
    </>
  );
}
