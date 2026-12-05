import { useState } from 'react';
import { X } from 'lucide-react';
import { useEditorActorRef, useEditorSelector } from '@/client/stores';

const fieldClass =
  'w-full rounded border border-border bg-background px-2 py-1.5 text-sm outline-none focus:border-ring';
const labelClass = 'mb-1 block text-[11px] font-medium text-muted-foreground';

export function FlowMetaPanel() {
  const actorRef = useEditorActorRef();
  const meta = useEditorSelector((snapshot) => snapshot.context.doc.meta);
  const [draft, setDraft] = useState('');

  const update = (patch: { description?: string; tags?: string[] }) => {
    actorRef.send({ type: 'META_UPDATE', ...patch });
  };

  const addTags = (raw: string) => {
    const values = raw
      .split(',')
      .map((tag) => tag.trim())
      .filter((tag) => tag.length > 0 && !meta.tags.includes(tag));
    setDraft('');
    if (values.length === 0) return;
    update({ tags: [...meta.tags, ...Array.from(new Set(values))] });
  };

  return (
    <section className="space-y-3 rounded border bg-muted/20 p-2">
      <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
        流程信息
      </div>

      <div>
        <label className={labelClass} htmlFor="flow-description">
          描述
        </label>
        <textarea
          id="flow-description"
          className={fieldClass}
          rows={3}
          placeholder="一句话说明这个流程做什么"
          value={meta.description ?? ''}
          onChange={(event) => update({ description: event.target.value })}
        />
      </div>

      <div>
        <div className={labelClass}>标签</div>
        <div className="mb-1 flex flex-wrap gap-1">
          {meta.tags.map((tag) => (
            <span
              key={tag}
              className="inline-flex items-center gap-1 rounded bg-accent px-2 py-0.5 text-[11px] text-accent-foreground"
            >
              {tag}
              <button
                type="button"
                aria-label={`删除标签 ${tag}`}
                title="删除标签"
                className="rounded-full p-0.5 hover:bg-background/60"
                onClick={() =>
                  update({ tags: meta.tags.filter((item) => item !== tag) })
                }
              >
                <X className="size-3" />
              </button>
            </span>
          ))}
          {meta.tags.length === 0 && (
            <span className="text-[10px] text-muted-foreground">
              暂无标签
            </span>
          )}
        </div>
        <input
          aria-label="添加标签"
          className={`${fieldClass} font-mono text-[11px]`}
          placeholder="输入标签后回车，支持逗号分隔"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ',') {
              event.preventDefault();
              addTags(draft);
            } else if (
              event.key === 'Backspace' &&
              draft.length === 0 &&
              meta.tags.length > 0
            ) {
              update({ tags: meta.tags.slice(0, -1) });
            }
          }}
          onBlur={() => {
            if (draft.trim()) addTags(draft);
          }}
        />
      </div>
    </section>
  );
}
