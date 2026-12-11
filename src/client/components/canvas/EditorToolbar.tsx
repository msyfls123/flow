import { useReactFlow } from '@xyflow/react';
import {
  ArrowLeft,
  Download,
  FilePlus2,
  GitBranch,
  LayoutTemplate,
  Lock,
  Play,
  Plus,
  Redo2,
  RotateCcw,
  Save,
  Trash2,
  Undo2,
} from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/client/components/ui/dropdown-menu';
import type { FlowNodeType } from '@/common/model';
import { useEditorActorRef, useEditorSelector } from '@/client/stores';
import { cn } from '@/client/lib/utils';
import { RunHistoryButton } from './RunHistoryDrawer';

const ADDABLE_NODES: Array<{ type: FlowNodeType; label: string }> = [
  { type: 'start', label: '开始' },
  { type: 'task', label: '任务' },
  { type: 'subflow', label: '子流程' },
  { type: 'end', label: '结束' },
  { type: 'logic-and', label: 'AND' },
  { type: 'logic-or', label: 'OR' },
  { type: 'logic-xor', label: 'XOR' },
  { type: 'logic-not', label: 'NOT' },
];

const iconButtonClass =
  'flex size-7 items-center justify-center rounded border border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40';

function formatTime(timestamp?: number): string {
  if (!timestamp) return '';
  return new Date(timestamp).toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function EditorToolbar({
  mode = 'demo',
  runOpen,
  versionMode = false,
  onRun,
  onOpenRun,
  onOpenVersions,
  onExport,
}: {
  mode?: 'demo' | 'cloud';
  runOpen: boolean;
  versionMode?: boolean;
  onRun: () => void;
  onOpenRun: (runId: string) => void;
  onOpenVersions: () => void;
  onExport: () => void;
}) {
  const actorRef = useEditorActorRef();
  const locked = runOpen || versionMode;
  const title = useEditorSelector((snapshot) => snapshot.context.doc.meta.title);
  const templateMode = useEditorSelector((snapshot) => {
    const tags = snapshot.context.doc.meta.tags;
    return tags.includes('demo')
      ? 'demo'
      : tags.includes('blank')
        ? 'blank'
        : 'flow';
  });
  const saveStatus = useEditorSelector(
    (snapshot) => snapshot.context.saveStatus,
  );
  const lastSavedAt = useEditorSelector(
    (snapshot) => snapshot.context.lastSavedAt,
  );
  const error = useEditorSelector((snapshot) => snapshot.context.error);
  const selectedCount = useEditorSelector(
    (snapshot) =>
      snapshot.context.doc.nodes.filter((node) => node.selected).length +
      snapshot.context.doc.edges.filter((edge) => edge.selected).length,
  );
  const nodeCount = useEditorSelector(
    (snapshot) => snapshot.context.doc.nodes.length,
  );
  const canUndo = useEditorSelector(
    (snapshot) => snapshot.context.past.length > 0,
  );
  const canRedo = useEditorSelector(
    (snapshot) => snapshot.context.future.length > 0,
  );
  const { screenToFlowPosition } = useReactFlow();

  const addNode = (type: FlowNodeType) => {
    if (locked) return;
    const center = screenToFlowPosition({
      x: window.innerWidth / 2,
      y: window.innerHeight / 2,
    });
    const offset = (nodeCount % 5) * 24;
    actorRef.send({
      type: 'NODE_ADD',
      nodeType: type,
      position: { x: center.x + offset, y: center.y + offset },
    });
  };

  const statusText =
    saveStatus === 'saving'
      ? '保存中…'
      : saveStatus === 'saved'
        ? `已保存 ${formatTime(lastSavedAt)}`
        : saveStatus === 'error'
          ? '保存失败'
          : '未保存';

  return (
    <div className="flex max-w-[calc(100vw-32px)] flex-wrap items-center gap-2 rounded-lg border bg-card/95 px-2 py-1.5 text-card-foreground shadow-sm backdrop-blur">
      <a
        href="/"
        aria-label="返回首页"
        title="返回首页"
        className={iconButtonClass}
      >
        <ArrowLeft className="size-3.5" />
      </a>

      <input
        aria-label="流程名称"
        disabled={locked}
        className="nodrag nopan h-8 w-48 rounded border border-transparent bg-transparent px-2 text-sm font-medium outline-none hover:border-border focus:border-ring disabled:cursor-not-allowed disabled:opacity-60"
        value={title}
        onChange={(event) =>
          actorRef.send({ type: 'TITLE_SET', title: event.target.value })
        }
        onKeyDown={(event) => event.stopPropagation()}
      />

      <span
        className={cn(
          'rounded px-1.5 py-0.5 text-[10px] font-semibold',
          templateMode === 'demo'
            ? 'bg-violet-500/15 text-violet-700 dark:text-violet-300'
            : templateMode === 'blank'
              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
              : 'bg-muted text-muted-foreground',
        )}
      >
        {templateMode === 'demo'
          ? 'DEMO'
          : templateMode === 'blank'
            ? '空白'
            : '流程'}
      </span>

      {locked && (
        <span
          className="flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300"
          title={
            versionMode
              ? '版本预览中，画布与 Inspector 不可编辑'
              : '运行面板打开时，画布与 Inspector 不可编辑'
          }
        >
          <Lock className="size-3" />
          {versionMode ? '版本预览中' : '运行中已锁定'}
        </span>
      )}

      <span className="h-5 w-px bg-border" />

      <button
        type="button"
        className={iconButtonClass}
        disabled={locked || !canUndo}
        aria-label="撤销"
        title="撤销 (Ctrl/Cmd+Z)"
        onClick={() => actorRef.send({ type: 'UNDO' })}
      >
        <Undo2 className="size-3.5" />
      </button>
      <button
        type="button"
        className={iconButtonClass}
        disabled={locked || !canRedo}
        aria-label="重做"
        title="重做 (Ctrl/Cmd+Shift+Z)"
        onClick={() => actorRef.send({ type: 'REDO' })}
      >
        <Redo2 className="size-3.5" />
      </button>

      <span className="h-5 w-px bg-border" />

      <span className="text-[11px] text-muted-foreground">
        {nodeCount} 个节点
      </span>

      <span className="h-5 w-px bg-border" />

      <DropdownMenu>
        <DropdownMenuTrigger
          disabled={locked}
          className="flex items-center gap-1 rounded border border-border bg-background px-2 py-1 text-[11px] font-medium outline-none hover:bg-muted aria-expanded:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Plus className="size-3.5" />
          新建节点
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-48">
          <DropdownMenuGroup>
            <DropdownMenuLabel>基础节点</DropdownMenuLabel>
            {ADDABLE_NODES.slice(0, 4).map((node) => (
              <DropdownMenuItem
                key={node.type}
                onClick={() => addNode(node.type)}
              >
                {node.label}
                <DropdownMenuShortcut>{node.type}</DropdownMenuShortcut>
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuLabel>逻辑节点</DropdownMenuLabel>
            {ADDABLE_NODES.slice(4).map((node) => (
              <DropdownMenuItem
                key={node.type}
                onClick={() => addNode(node.type)}
              >
                {node.label}
                <DropdownMenuShortcut>{node.type}</DropdownMenuShortcut>
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>

      <span className="h-5 w-px bg-border" />

      <button
        type="button"
        className={cn(iconButtonClass, runOpen && 'bg-muted text-foreground')}
        disabled={versionMode}
        aria-label="运行流程"
        title="运行流程 (Ctrl/Cmd+Enter)"
        onClick={onRun}
      >
        <Play className="size-3.5" />
      </button>

      <button
        type="button"
        className={iconButtonClass}
        disabled={versionMode}
        aria-label="导出 XState 配置"
        title="导出 XState 配置"
        onClick={onExport}
      >
        <Download className="size-3.5" />
      </button>

      <button
        type="button"
        className={iconButtonClass}
        disabled={locked}
        aria-label="自动布局"
        title="使用 d3.hierarchy 自动布局"
        onClick={() => actorRef.send({ type: 'FLOW_LAYOUT' })}
      >
        <LayoutTemplate className="size-3.5" />
      </button>

      <button
        type="button"
        className={iconButtonClass}
        disabled={locked || selectedCount === 0}
        aria-label="删除选中"
        title="删除选中"
        onClick={() => actorRef.send({ type: 'REMOVE_SELECTED' })}
      >
        <Trash2 className="size-3.5" />
      </button>

      <button
        type="button"
        className={iconButtonClass}
        disabled={locked}
        aria-label="立即保存"
        title="立即保存 (Ctrl/Cmd+S)"
        onClick={() => actorRef.send({ type: 'FLUSH_SAVE', urgent: true })}
      >
        <Save className="size-3.5" />
      </button>

      {mode === 'cloud' && !versionMode && (
        <RunHistoryButton onOpenRun={onOpenRun} />
      )}

      {mode === 'cloud' && (
        <button
          type="button"
          className={cn(
            iconButtonClass,
            versionMode && 'bg-muted text-foreground',
          )}
          disabled={runOpen || versionMode}
          aria-label="查看历史版本"
          title="查看历史版本"
          onClick={onOpenVersions}
        >
          <GitBranch className="size-3.5" />
        </button>
      )}

      {mode === 'demo' && (
        <>
          <button
            type="button"
            className={iconButtonClass}
            disabled={locked}
            aria-label="新建空白流程"
            title="新建空白流程（只有 start）"
            onClick={() => {
              if (window.confirm('新建空白流程？当前画布内容会被替换。')) {
                actorRef.send({ type: 'FLOW_NEW' });
              }
            }}
          >
            <FilePlus2 className="size-3.5" />
          </button>

          <button
            type="button"
            className={iconButtonClass}
            disabled={locked}
            aria-label="加载演示流程"
            title="加载演示流程"
            onClick={() => {
              if (window.confirm('加载演示流程？当前画布内容会被替换。')) {
                actorRef.send({ type: 'FLOW_RESET' });
              }
            }}
          >
            <RotateCcw className="size-3.5" />
          </button>
        </>
      )}

      <span className="h-5 w-px bg-border" />

      <span
        className={cn(
          'flex items-center gap-1 text-[11px]',
          saveStatus === 'error' ? 'text-destructive' : 'text-muted-foreground',
        )}
        title={error}
      >
        <span
          className={cn(
            'size-1.5 rounded-full',
            saveStatus === 'saved' && 'bg-emerald-500',
            saveStatus === 'saving' && 'animate-pulse bg-amber-500',
            saveStatus === 'pending' && 'bg-amber-500',
            saveStatus === 'error' && 'bg-destructive',
            saveStatus === 'idle' && 'bg-muted-foreground',
          )}
        />
        {statusText}
      </span>
    </div>
  );
}
