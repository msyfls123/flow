import { useMemo, useRef, useState, type ReactNode } from 'react';
import { ExternalLink, Variable, X } from 'lucide-react';
import { validateExpression, varsReference } from '@/common/expression';
import { useEditorSelector } from '@/client/stores';
import { cn } from '@/client/lib/utils';
import { VariablesPanel } from './VariablesPanel';

const JSONATA_DOCS = 'https://docs.jsonata.org/overview';

interface ExpressionEditorProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  /** One expression per line (logic node operands). */
  multiline?: boolean;
  rows?: number;
  placeholder?: string;
  label?: string;
  className?: string;
}

const TOKEN_PATTERN =
  /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\$[A-Za-z_]\w*|\b(?:and|or|not|true|false|null)\b|\b(?:vars|meta|event|output)\b|\b\d+(?:\.\d+)?\b|==|!=|<=|>=|[=<>+\-*/%!]|[A-Za-z_]\w*)/g;

function tokenClass(token: string): string {
  if (token.startsWith('"') || token.startsWith("'")) return 'text-emerald-600';
  if (token.startsWith('$')) return 'text-violet-600';
  if (['and', 'or', 'not', 'true', 'false', 'null'].includes(token)) {
    return 'font-medium text-sky-600';
  }
  if (['vars', 'meta', 'event', 'output'].includes(token)) {
    return 'font-medium text-amber-600';
  }
  if (/^\d/.test(token)) return 'text-rose-600';
  if (/^[=<>+\-*/%!]|^==|^!=|^<=|^>=/.test(token)) {
    return 'text-rose-600';
  }
  return 'text-foreground';
}

function highlight(source: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let key = 0;

  for (const match of source.matchAll(TOKEN_PATTERN)) {
    const index = match.index ?? 0;
    if (index > lastIndex) {
      nodes.push(source.slice(lastIndex, index));
    }
    const token = match[0];
    nodes.push(
      <span key={`t${key++}`} className={tokenClass(token)}>
        {token}
      </span>,
    );
    lastIndex = index + token.length;
  }

  if (lastIndex < source.length) {
    nodes.push(source.slice(lastIndex));
  }

  return nodes;
}


function formatDefault(value: unknown): string {
  if (value === undefined) return '—';
  if (typeof value === 'string') return JSON.stringify(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

const COMMON_OPERATORS: Array<{ token: string; insert: string; caret?: number }> = [
  { token: '==', insert: ' == ' },
  { token: '!=', insert: ' != ' },
  { token: '>=', insert: ' >= ' },
  { token: '<=', insert: ' <= ' },
  { token: '>', insert: ' > ' },
  { token: '<', insert: ' < ' },
  { token: 'and', insert: ' and ' },
  { token: 'or', insert: ' or ' },
  { token: 'not', insert: 'not ' },
  { token: '+', insert: ' + ' },
  { token: '-', insert: ' - ' },
  { token: '*', insert: ' * ' },
  { token: '/', insert: ' / ' },
  { token: '$exists()', insert: '$exists()', caret: 1 },
  { token: '$length()', insert: '$length()', caret: 1 },
  { token: '$contains()', insert: '$contains()', caret: 1 },
];

const chipClass =
  'rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground hover:bg-muted/70 hover:text-foreground';

export function ExpressionEditor({
  id,
  value,
  onChange,
  multiline = false,
  rows = 3,
  placeholder,
  label,
  className,
}: ExpressionEditorProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [varsOpen, setVarsOpen] = useState(false);
  const [popover, setPopover] = useState<{ left: number; top: number } | null>(
    null,
  );
  const variables = useEditorSelector((snapshot) => snapshot.context.doc.variables);
  const nodes = useEditorSelector((snapshot) => snapshot.context.doc.nodes);

  const errors = useMemo(() => {
    if (!value.trim()) return [];
    const lines = multiline ? value.split('\n') : [value];
    return lines
      .map((line, index) => {
        if (!line.trim()) return null;
        const result = validateExpression(line);
        if (result.ok) return null;
        return `${multiline ? `第 ${index + 1} 行：` : ''}${result.message}`;
      })
      .filter((item): item is string => Boolean(item));
  }, [multiline, value]);

  const insert = (text: string, caretFromEnd = 0) => {
    const textarea = textareaRef.current;
    const start = textarea?.selectionStart ?? value.length;
    const end = textarea?.selectionEnd ?? value.length;
    const next = `${value.slice(0, start)}${text}${value.slice(end)}`;
    onChange(next);

    const caret = start + text.length - caretFromEnd;
    window.requestAnimationFrame(() => {
      textarea?.focus();
      textarea?.setSelectionRange(caret, caret);
    });
  };

  const outputNodes = nodes.filter(
    (node) => node.type !== 'end' && node.type !== 'start',
  );

  return (
    <div className={cn('space-y-2', className)}>
      {label && (
        <label className="block text-[11px] font-medium text-muted-foreground" htmlFor={id}>
          {label}
        </label>
      )}

      <div className="overflow-hidden rounded border border-border bg-background focus-within:border-ring">
        <div className="relative">
          <pre
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 overflow-hidden whitespace-pre-wrap break-words p-2 font-mono text-xs leading-5"
          >
            {highlight(value)}
            {'\n'}
          </pre>
          <textarea
            ref={textareaRef}
            id={id}
            className="relative block w-full resize-none whitespace-pre-wrap break-words bg-transparent p-2 font-mono text-xs leading-5 text-transparent caret-foreground outline-none selection:bg-primary/25 placeholder:text-muted-foreground"
            rows={rows}
            spellCheck={false}
            autoComplete="off"
            placeholder={placeholder}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            onScroll={(event) => {
              const pre = event.currentTarget.previousElementSibling as HTMLElement | null;
              if (!pre) return;
              pre.scrollTop = event.currentTarget.scrollTop;
              pre.scrollLeft = event.currentTarget.scrollLeft;
            }}
          />
        </div>
      </div>

      {errors.length > 0 && (
        <p className="text-[10px] text-destructive">{errors[0]}</p>
      )}

      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
            可用变量
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="flex items-center gap-0.5 text-[10px] text-muted-foreground hover:text-foreground"
              title="查看运行时 vars、声明变量与节点输出"
              onClick={(event) => {
                if (varsOpen) {
                  setVarsOpen(false);
                  return;
                }
                const rect = event.currentTarget.getBoundingClientRect();
                setPopover({
                  left: Math.max(8, Math.min(rect.right - 320, window.innerWidth - 328)),
                  top: Math.min(rect.bottom + 6, window.innerHeight - 420),
                });
                setVarsOpen(true);
              }}
            >
              <Variable className="size-3" />
              变量
            </button>
            <a
              href={JSONATA_DOCS}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-0.5 text-[10px] text-muted-foreground hover:text-foreground"
              title="JSONata 语法文档"
            >
              JSONata 语法
              <ExternalLink className="size-3" />
            </a>
          </div>
        </div>

        <div className="flex flex-wrap gap-1">
          {variables.map((variable) => (
            <button
              key={variable.key}
              type="button"
              className={chipClass}
              title={`${variable.type} · 默认值 ${formatDefault(variable.defaultValue)}`}
              onClick={() => insert(varsReference(variable.key))}
            >
              {varsReference(variable.key)}
              <span className="ml-1 text-muted-foreground/70">
                {variable.type}
              </span>
            </button>
          ))}
          {variables.length === 0 && (
            <span className="text-[10px] text-muted-foreground">
              尚未定义变量，可直接使用节点输出：
            </span>
          )}
        </div>

        {outputNodes.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {outputNodes.slice(0, 8).map((node) => (
              <button
                key={node.id}
                type="button"
                className={chipClass}
                title={`节点输出会写入 ${varsReference(node.id)}`}
                onClick={() => insert(varsReference(node.id))}
              >
                {varsReference(node.id)}
                <span className="ml-1 text-muted-foreground/70">
                  {node.data.label}
                </span>
              </button>
            ))}
            {outputNodes.length > 8 && (
              <span className="self-center text-[10px] text-muted-foreground">
                +{outputNodes.length - 8}
              </span>
            )}
          </div>
        )}

        <div className="flex flex-wrap gap-1 pt-0.5">
          {COMMON_OPERATORS.map((operator) => (
            <button
              key={operator.token}
              type="button"
              className={chipClass}
              onClick={() => insert(operator.insert, operator.caret ?? 0)}
            >
              {operator.token}
            </button>
          ))}
        </div>
      </div>

      {varsOpen && popover && (
        <>
          <div
            className="fixed inset-0 z-40"
            onClick={() => setVarsOpen(false)}
          />
          <div
            className="fixed z-50 max-h-[70vh] w-80 overflow-y-auto rounded-lg border bg-card p-3 text-card-foreground shadow-xl"
            style={popover}
          >
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold">变量与节点输出</span>
              <button
                type="button"
                aria-label="关闭变量面板"
                className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                onClick={() => setVarsOpen(false)}
              >
                <X className="size-3.5" />
              </button>
            </div>
            <VariablesPanel
              onInsert={(reference) => {
                insert(reference);
                setVarsOpen(false);
              }}
            />
          </div>
        </>
      )}
    </div>
  );
}
