import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { avatarFor } from '@ebichu-cc/auth';
import {
  Copy,
  FilePlus2,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/client/components/ui/dropdown-menu';
import {
  createFlowId,
  type FlowDocument,
  type FlowSummary,
  type Page,
} from '@/common/model';
import { createBlankDocument, createDemoDocument } from '@/common/demo';
import type { FlowUser } from '@/server/auth';

interface FlowErrorBody {
  error?: { message?: string; code?: string };
}

async function readError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as FlowErrorBody;
    return body.error?.message ?? `请求失败（${response.status}）`;
  } catch {
    return `请求失败（${response.status}）`;
  }
}

function newDocument(kind: 'blank' | 'demo'): FlowDocument {
  const now = Date.now();
  const base =
    kind === 'blank'
      ? createBlankDocument({ now, title: '未命名流程' })
      : createDemoDocument({ now, title: 'flow 功能演示' });
  return {
    ...base,
    id: createFlowId(),
    version: 0,
    meta: { ...base.meta, createdAt: now, updatedAt: now },
  };
}

function formatTime(value: number): string {
  return new Date(value).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

const buttonClass =
  'inline-flex items-center gap-1.5 rounded border bg-background px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50';

export function FlowList({ user }: { user: FlowUser }) {
  const [items, setItems] = useState<FlowSummary[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [cursor, setCursor] = useState<string | undefined>();
  const requestId = useRef(0);

  const load = useCallback(
    async (search: string, nextCursor?: string) => {
      const current = ++requestId.current;
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams();
        if (search.trim()) params.set('query', search.trim());
        if (nextCursor) params.set('cursor', nextCursor);
        const response = await fetch(`/api/flows?${params.toString()}`, {
          credentials: 'include',
        });
        if (response.status === 401) {
          window.location.href = `/auth/login?returnTo=${encodeURIComponent('/')}`;
          return;
        }
        if (!response.ok) throw new Error(await readError(response));
        const page = (await response.json()) as Page<FlowSummary>;
        if (current !== requestId.current) return;
        setItems((previous) =>
          nextCursor ? [...previous, ...page.items] : page.items,
        );
        setCursor(page.nextCursor);
      } catch (loadError) {
        if (current !== requestId.current) return;
        setError(
          loadError instanceof Error ? loadError.message : '读取流程列表失败',
        );
      } finally {
        if (current === requestId.current) setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load(query);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [load, query]);

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'visible') void load(query);
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [load, query]);

  const create = async (kind: 'blank' | 'demo') => {
    setBusy(`create:${kind}`);
    setError(null);
    try {
      const response = await fetch('/api/flows', {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ doc: newDocument(kind) }),
      });
      if (!response.ok) throw new Error(await readError(response));
      const doc = (await response.json()) as FlowDocument;
      window.location.href = `/flow/${doc.id}`;
    } catch (createError) {
      setError(
        createError instanceof Error ? createError.message : '创建流程失败',
      );
      setBusy(null);
    }
  };

  const duplicate = async (id: string) => {
    setBusy(`duplicate:${id}`);
    setError(null);
    try {
      const response = await fetch(
        `/api/flows/${encodeURIComponent(id)}/duplicate`,
        { method: 'POST', credentials: 'include' },
      );
      if (!response.ok) throw new Error(await readError(response));
      await load(query);
    } catch (duplicateError) {
      setError(
        duplicateError instanceof Error
          ? duplicateError.message
          : '复制流程失败',
      );
    } finally {
      setBusy(null);
    }
  };

  const remove = async (flow: FlowSummary) => {
    if (!window.confirm(`删除「${flow.title}」？此操作不可撤销。`)) return;
    setBusy(`delete:${flow.id}`);
    setError(null);
    try {
      const response = await fetch(
        `/api/flows/${encodeURIComponent(flow.id)}`,
        { method: 'DELETE', credentials: 'include' },
      );
      if (!response.ok) throw new Error(await readError(response));
      setItems((previous) => previous.filter((item) => item.id !== flow.id));
    } catch (deleteError) {
      setError(
        deleteError instanceof Error ? deleteError.message : '删除流程失败',
      );
    } finally {
      setBusy(null);
    }
  };

  const logout = async () => {
    await fetch('/auth/logout', { method: 'POST', credentials: 'include' });
    window.location.href = '/';
  };

  const isEmpty = useMemo(
    () => !loading && items.length === 0,
    [items.length, loading],
  );
  const avatar = useMemo(() => avatarFor(user.email), [user.email]);

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-3 px-6 py-4">
          <div className="mr-auto flex items-center gap-2.5">
            <span
              aria-hidden="true"
              title={user.email}
              className="flex size-9 shrink-0 items-center justify-center rounded-full text-sm font-semibold text-black"
              style={{ backgroundColor: avatar.bgColor }}
            >
              {avatar.initial}
            </span>
            <div>
              <h1 className="text-lg font-semibold">flow 工作流</h1>
              <p className="text-xs text-muted-foreground">
                {user.email} · Cloudflare 持久化
              </p>
            </div>
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger
              className={buttonClass}
              disabled={busy !== null}
            >
              <Plus className="size-3.5" />
              新建流程
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuItem onClick={() => void create('blank')}>
                <FilePlus2 className="size-3.5" />
                空白流程
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => void create('demo')}>
                <Sparkles className="size-3.5" />
                演示模板
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <a href="/playground" className={buttonClass}>
            体验版
          </a>
          <button type="button" className={buttonClass} onClick={logout}>
            <LogOut className="size-3.5" />
            退出
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-6 py-6">
        <div className="mb-4 flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              aria-label="搜索流程"
              className="w-full rounded border bg-background py-1.5 pl-8 pr-2 text-sm outline-none focus:border-ring"
              placeholder="搜索标题、描述或标签"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          <button
            type="button"
            className={buttonClass}
            disabled={loading}
            onClick={() => void load(query)}
          >
            <RefreshCw className={`size-3.5 ${loading ? 'animate-spin' : ''}`} />
            刷新
          </button>
        </div>

        {error && (
          <div className="mb-4 rounded border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">
            {error}
          </div>
        )}

        {isEmpty ? (
          <div className="rounded border border-dashed py-16 text-center text-sm text-muted-foreground">
            还没有流程。创建空白流程或从演示模板开始。
          </div>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {items.map((flow) => (
              <li
                key={flow.id}
                className="group rounded-lg border bg-card p-4 transition hover:border-ring"
              >
                <div className="flex items-start gap-2">
                  <a
                    href={`/flow/${flow.id}`}
                    className="min-w-0 flex-1"
                  >
                    <div className="truncate text-sm font-semibold">
                      {flow.title}
                    </div>
                    {flow.description && (
                      <div className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
                        {flow.description}
                      </div>
                    )}
                  </a>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      aria-label={`复制 ${flow.title}`}
                      title="复制流程"
                      className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                      disabled={busy !== null}
                      onClick={() => void duplicate(flow.id)}
                    >
                      <Copy className="size-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label={`删除 ${flow.title}`}
                      title="删除流程"
                      className="rounded p-1 text-destructive hover:bg-destructive/10"
                      disabled={busy !== null}
                      onClick={() => void remove(flow)}
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
                  <span className="rounded bg-muted px-1.5 py-0.5 font-mono">
                    v{flow.version}
                  </span>
                  <span className="rounded bg-muted px-1.5 py-0.5">
                    {flow.nodeCount} 节点 · {flow.edgeCount} 连线
                  </span>
                  <span className="ml-auto">{formatTime(flow.updatedAt)}</span>
                </div>

                {flow.tags.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {flow.tags.map((tag) => (
                      <span
                        key={tag}
                        className="rounded bg-accent px-1.5 py-0.5 text-[10px] text-accent-foreground"
                      >
                        {tag}
                      </span>
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}

        {cursor && (
          <div className="mt-4 flex justify-center">
            <button
              type="button"
              className={buttonClass}
              disabled={loading}
              onClick={() => void load(query, cursor)}
            >
              加载更多
            </button>
          </div>
        )}
      </main>
    </div>
  );
}
