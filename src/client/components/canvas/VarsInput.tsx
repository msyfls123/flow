import { useRef, useState, type ReactNode, type Ref } from 'react';
import { ExternalLink, Variable } from 'lucide-react';
import { varsReference } from '@/common/expression';
import { useEditorSelector } from '@/client/stores';
import { cn } from '@/client/lib/utils';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/client/components/ui/popover';

const JSONATA_DOCS = 'https://docs.jsonata.org/overview';

type VarsInputMode = 'template' | 'expression' | 'key';

interface SyntaxSnippet {
  label: string;
  insert: string;
  hint: string;
}

const SYNTAX_SNIPPETS: SyntaxSnippet[] = [
  { label: 'and', insert: ' and ', hint: '逻辑与' },
  { label: 'or', insert: ' or ', hint: '逻辑或' },
  { label: 'not', insert: 'not ', hint: '逻辑非' },
  { label: '==', insert: ' == ', hint: '相等' },
  { label: '!=', insert: ' != ', hint: '不相等' },
  { label: '>', insert: ' > ', hint: '大于' },
  { label: '<', insert: ' < ', hint: '小于' },
  { label: '$exists()', insert: '$exists()', hint: '是否存在' },
  { label: '$length()', insert: '$length()', hint: '长度' },
  { label: '$contains()', insert: '$contains()', hint: '包含' },
  { label: '$number()', insert: '$number()', hint: '转数字' },
  { label: '$string()', insert: '$string()', hint: '转字符串' },
];

const fieldClass =
  'w-full rounded border border-border bg-background py-1 pl-1.5 font-mono text-[11px] outline-none focus:border-ring';

function toInsertion(mode: VarsInputMode, key: string): string {
  if (mode === 'key') return key;
  const reference = varsReference(key);
  return mode === 'expression' ? reference : `{{ ${reference} }}`;
}

function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <div className="mb-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
      {children}
    </div>
  );
}

/**
 * Text / textarea for values that reference flow variables. The popover lists
 * declared variables and node outputs, plus basic JSONata snippets.
 */
export function VarsInput({
  value,
  onChange,
  mode = 'template',
  placeholder,
  ariaLabel,
  multiline = false,
  rows = 2,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  mode?: VarsInputMode;
  placeholder?: string;
  ariaLabel?: string;
  multiline?: boolean;
  rows?: number;
  className?: string;
}) {
  const doc = useEditorSelector((snapshot) => snapshot.context.doc);
  const [open, setOpen] = useState(false);
  const fieldRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);

  const declared = doc.variables.map((variable) => ({
    key: variable.key,
    reference: varsReference(variable.key),
    label: variable.description,
    meta: variable.type,
  }));
  const outputs = doc.nodes
    .filter((node) => node.type !== 'start' && node.type !== 'end')
    .map((node) => ({
      key: node.id,
      reference: varsReference(node.id),
      label: `${node.data.label} · ${node.id}`,
      meta: 'node',
    }));

  const insert = (text: string) => {
    const field = fieldRef.current;
    const start = field?.selectionStart ?? value.length;
    const end = field?.selectionEnd ?? value.length;
    const next = value.slice(0, start) + text + value.slice(end);
    onChange(next);
    setOpen(false);
    requestAnimationFrame(() => {
      field?.focus();
      const position = start + text.length;
      field?.setSelectionRange(position, position);
    });
  };

  const field = multiline ? (
    <textarea
      ref={fieldRef as Ref<HTMLTextAreaElement>}
      aria-label={ariaLabel}
      className={cn(fieldClass, 'pr-7', className)}
      rows={rows}
      placeholder={placeholder}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  ) : (
    <input
      ref={fieldRef as Ref<HTMLInputElement>}
      aria-label={ariaLabel}
      className={cn(fieldClass, 'pr-7', className)}
      placeholder={placeholder}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  );

  return (
    <div className="relative flex items-center">
      {field}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          type="button"
          aria-label="插入变量"
          title="插入变量 / JSONata"
          className="absolute right-0.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <Variable className="size-3" />
        </PopoverTrigger>
        <PopoverContent className="w-72 p-0">
          <div className="max-h-80 overflow-y-auto p-2">
            <SectionLabel>流程变量</SectionLabel>
            {declared.length === 0 && outputs.length === 0 ? (
              <p className="px-1 text-[10px] text-muted-foreground">
                尚未定义变量。可先在 Inspector 变量面板中声明。
              </p>
            ) : (
              <div className="space-y-0.5">
                {[...declared, ...outputs].map((item, index) => (
                  <button
                    key={`${item.reference}:${index}`}
                    type="button"
                    className="flex w-full items-center justify-between gap-2 rounded px-1.5 py-1 text-left hover:bg-muted"
                    title={item.label}
                    onClick={() => insert(toInsertion(mode, item.key))}
                  >
                    <span className="min-w-0 truncate font-mono text-[10px] text-foreground">
                      {mode === 'key' ? item.key : item.reference}
                    </span>
                    <span className="shrink-0 text-[9px] text-muted-foreground">
                      {item.meta}
                    </span>
                  </button>
                ))}
              </div>
            )}

            {mode !== 'key' && (
              <>
                <div className="mt-2 border-t pt-2">
                  <SectionLabel>JSONata 语法</SectionLabel>
                  <div className="flex flex-wrap gap-1">
                    {SYNTAX_SNIPPETS.map((snippet) =>
                      mode === 'expression' ? (
                        <button
                          key={snippet.label}
                          type="button"
                          title={snippet.hint}
                          className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] hover:bg-muted"
                          onClick={() => insert(snippet.insert)}
                        >
                          {snippet.label}
                        </button>
                      ) : (
                        <span
                          key={snippet.label}
                          title={snippet.hint}
                          className="rounded border border-border/60 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
                        >
                          {snippet.label}
                        </span>
                      ),
                    )}
                  </div>
                </div>
                {mode === 'template' && (
                  <p className="mt-1.5 text-[9px] text-muted-foreground">
                    模板可写 `{'{{ vars.x }}'}`；花括号内支持 JSONata 表达式。切换为表达式字段（如取值表达式）时可直接插入操作符。
                  </p>
                )}
              </>
            )}

            <a
              href={JSONATA_DOCS}
              target="_blank"
              rel="noreferrer"
              className="mt-2 inline-flex items-center gap-1 text-[10px] text-blue-600 hover:underline"
            >
              <ExternalLink className="size-3" />
              JSONata 语法
            </a>
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}
