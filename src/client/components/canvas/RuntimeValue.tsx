import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronRight, Copy } from 'lucide-react';
import { JSONTree } from 'react-json-tree';
import {
  fileToDataUrl,
  formatBytes,
  isFileRef,
  isImageRef,
  type FileRef,
} from '@/common/model';
import { cn } from '@/client/lib/utils';
import {
  formatValue,
  isExpandableValue,
  stringifyForCopy,
  toTreeValue,
} from '@/client/lib/runValue';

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

const valueActionClass =
  'flex size-7 shrink-0 items-center justify-center rounded-md border border-border bg-background text-muted-foreground shadow-sm transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30';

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
    <div className="mt-0.5 min-w-0 space-y-0.5">
      {isImageRef(file) && src && (
        <a href={src} target="_blank" rel="noreferrer" title={file.filename}>
          <img
            src={src}
            alt={file.filename}
            className="max-h-16 rounded border border-border object-contain"
          />
        </a>
      )}
      <div className="flex min-w-0 items-center gap-1">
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

/**
 * Renders a runtime value with a copy button and, for objects, a toggle that
 * expands a collapsible JSON tree.
 */
export function RuntimeValue({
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
    <div className="min-w-0">
      {!isFileRef(value) && (
        <div className="flex min-w-0 items-start gap-1">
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
        <div className="mt-1 max-h-72 w-full max-w-full overflow-auto rounded border border-border bg-background p-2 font-mono text-[11px] leading-relaxed">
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
