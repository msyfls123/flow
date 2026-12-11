import { useEffect, useRef, useState } from 'react';
import { Check, Loader2, X } from 'lucide-react';
import type { FlowDocument, FlowVersionSummary } from '@/common/model';
import { getFlowRepository } from '@/client/persistence';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/client/components/ui/select';

function formatSavedAt(timestamp: number): string {
  return new Date(timestamp).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : '版本操作失败';
}

export function VersionBar({
  flowId,
  currentVersion,
  onPreview,
  onApplied,
  onCancel,
}: {
  flowId: string;
  currentVersion: number;
  onPreview: (doc: FlowDocument | null) => void;
  onApplied: (doc: FlowDocument) => void;
  onCancel: () => void;
}) {
  const repo = getFlowRepository();
  const initialVersion = useRef(currentVersion);
  const [items, setItems] = useState<FlowVersionSummary[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [previewing, setPreviewing] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const preview = async (version: number) => {
    setPreviewing(true);
    setError(null);
    try {
      const doc = await repo.getVersion(flowId, version);
      if (!doc) {
        onPreview(null);
        setError('该版本不存在');
        return;
      }
      onPreview({
        ...doc,
        nodes: doc.nodes.map((node) => ({ ...node, selected: false })),
        edges: doc.edges.map((edge) => ({ ...edge, selected: false })),
      });
    } catch (cause) {
      setError(message(cause));
    } finally {
      setPreviewing(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    void repo
      .listVersions(flowId)
      .then((list) => {
        if (cancelled) return;
        setItems(list);
        const initial =
          list.find((item) => item.version === initialVersion.current) ?? list[0];
        if (initial) {
          setSelected(String(initial.version));
          void preview(initial.version);
        }
      })
      .catch((cause) => {
        if (!cancelled) setError(message(cause));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // The bar mounts for one preview session; currentVersion is initial-only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flowId]);

  const apply = async () => {
    if (!selected || applying) return;
    setApplying(true);
    setError(null);
    try {
      const doc = await repo.restoreVersion(flowId, Number(selected));
      onApplied(doc);
    } catch (cause) {
      setError(message(cause));
    } finally {
      setApplying(false);
    }
  };

  const busy = loading || previewing || applying;

  return (
    <div className="flex max-w-[calc(100vw-32px)] flex-wrap items-center gap-2 rounded-lg border bg-card/95 px-2 py-1.5 text-card-foreground shadow-sm backdrop-blur">
      <span className="text-[11px] font-medium text-muted-foreground">版本</span>

      {items.length === 0 && !loading ? (
        <span className="text-[11px] text-muted-foreground">暂无历史版本</span>
      ) : (
        <Select
          value={selected}
          onValueChange={(value) => {
            setSelected(value);
            void preview(Number(value));
          }}
          disabled={loading || applying}
        >
          <SelectTrigger className="w-56" aria-label="选择版本">
            <SelectValue>
              {(value) => {
                const item = items.find(
                  (candidate) => String(candidate.version) === value,
                );
                if (!item) return loading ? '读取中…' : '选择版本';
                return `v${item.version} · ${formatSavedAt(item.createdAt)}`;
              }}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {items.map((item) => (
              <SelectItem key={item.version} value={String(item.version)}>
                v{item.version} · {formatSavedAt(item.createdAt)}
                {item.version === initialVersion.current ? ' · 当前' : ''}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}

      <button
        type="button"
        className="inline-flex items-center gap-1 rounded border border-border bg-background px-2 py-1 text-[11px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
        disabled={!selected || busy}
        title="把当前预览的版本固化为新版本"
        onClick={() => void apply()}
      >
        {applying ? (
          <Loader2 className="size-3.5 animate-spin" />
        ) : (
          <Check className="size-3.5" />
        )}
        应用
      </button>

      <button
        type="button"
        className="inline-flex items-center gap-1 rounded border border-border bg-background px-2 py-1 text-[11px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
        disabled={applying}
        title="放弃版本预览"
        onClick={onCancel}
      >
        <X className="size-3.5" />
        取消
      </button>

      {previewing && (
        <span className="text-[10px] text-muted-foreground">读取版本…</span>
      )}
      {error && <span className="text-[10px] text-destructive">{error}</span>}
    </div>
  );
}
