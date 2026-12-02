import { Trash2, Ungroup } from 'lucide-react';
import {
  getHandles,
  NODE_TYPE_LABELS,
  type EdgeData,
  type FlowEdge,
  type FlowNode,
  type FlowNodeData,
} from '@/core/model';
import { useEditorActorRef, useEditorSelector } from '@/stores';

const fieldClass =
  'w-full rounded border border-border bg-background px-2 py-1.5 text-sm outline-none focus:border-ring';
const labelClass = 'mb-1 block text-[11px] font-medium text-muted-foreground';

function executionLabel(node: FlowNode): string {
  const execution = node.data.execution;
  if (!execution) return '无执行配置';
  switch (execution.kind) {
    case 'instant':
      return '即时节点';
    case 'invoke':
      return `异步动作 · ${execution.invoke.type}`;
    case 'wait':
      return `等待 · ${execution.wait.kind}`;
    case 'final':
      return `结束 · ${execution.outcome}`;
  }
}

function NodeInspector({ node }: { node: FlowNode }) {
  const actorRef = useEditorActorRef();

  const update = (data: Partial<FlowNodeData>) => {
    actorRef.send({ type: 'NODE_UPDATE', id: node.id, data });
  };

  return (
    <div className="space-y-4">
      <div>
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-[11px] uppercase tracking-wide text-muted-foreground">
              {NODE_TYPE_LABELS[node.type]}
            </div>
            <div className="text-sm font-semibold">节点</div>
          </div>
          <div className="flex items-center gap-1">
            {node.type === 'subflow' && (
              <button
                type="button"
                aria-label="解组子流程"
                title="解组子流程"
                className="rounded border border-border p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                onClick={() =>
                  actorRef.send({ type: 'UNGROUP_SUBFLOW', id: node.id })
                }
              >
                <Ungroup className="size-3.5" />
              </button>
            )}
            <button
              type="button"
              aria-label="删除节点"
              title="删除节点"
              className="rounded border border-destructive/40 p-1.5 text-destructive hover:bg-destructive/10"
              onClick={() =>
                actorRef.send({ type: 'NODES_REMOVE', ids: [node.id] })
              }
            >
              <Trash2 className="size-3.5" />
            </button>
          </div>
        </div>
        <div className="mt-1 break-all font-mono text-[10px] text-muted-foreground">
          {node.id}
        </div>
      </div>

      <div>
        <label className={labelClass} htmlFor="inspector-node-label">
          标签
        </label>
        <input
          id="inspector-node-label"
          className={fieldClass}
          value={node.data.label}
          onChange={(event) => update({ label: event.target.value })}
        />
      </div>

      <div>
        <label className={labelClass} htmlFor="inspector-node-description">
          描述
        </label>
        <textarea
          id="inspector-node-description"
          className={fieldClass}
          rows={3}
          value={node.data.description ?? ''}
          onChange={(event) =>
            update({ description: event.target.value || undefined })
          }
        />
      </div>

      <div className="rounded border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
        执行模式：{executionLabel(node)}
        <div className="mt-1 text-[10px]">
          M4 将在这里配置动作、输入输出映射与重试策略。
        </div>
      </div>

      {node.type === 'end' && (
        <div>
          <label className={labelClass} htmlFor="inspector-end-outcome">
            结束结果
          </label>
          <select
            id="inspector-end-outcome"
            className={fieldClass}
            value={
              node.data.execution?.kind === 'final'
                ? node.data.execution.outcome
                : 'success'
            }
            onChange={(event) =>
              update({
                execution: {
                  kind: 'final',
                  outcome: event.target.value as 'success' | 'failure',
                },
              })
            }
          >
            <option value="success">成功</option>
            <option value="failure">失败</option>
          </select>
        </div>
      )}

      {node.type.startsWith('logic-') && (
        <div>
          <label className={labelClass} htmlFor="inspector-logic-operands">
            条件表达式（JSONata，每行一个）
          </label>
          <textarea
            id="inspector-logic-operands"
            className={`${fieldClass} font-mono text-xs`}
            rows={5}
            value={(node.data.gate?.operands ?? []).join('\n')}
            onChange={(event) =>
              update({
                gate: {
                  operands: event.target.value
                    .split('\n')
                    .map((line) => line.trim())
                    .filter(Boolean),
                },
              })
            }
          />
          {node.type === 'logic-xor' && (
            <p className="mt-1 text-[10px] text-muted-foreground">
              XOR 的分支条件配置在连线上；这里暂不参与编译。
            </p>
          )}
        </div>
      )}

      <div>
        <div className={labelClass}>端口</div>
        <div className="space-y-1">
          {getHandles(node).map((handle) => (
            <div
              key={handle.id}
              className="flex items-center justify-between rounded bg-muted/30 px-2 py-1 font-mono text-[10px]"
            >
              <span>{handle.id}</span>
              <span className="text-muted-foreground">
                {handle.kind === 'target' ? '输入' : '输出'} · {handle.type}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function EdgeInspector({ edge }: { edge: FlowEdge }) {
  const actorRef = useEditorActorRef();

  const update = (data: Partial<EdgeData>) => {
    actorRef.send({ type: 'EDGE_UPDATE', id: edge.id, data });
  };

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-[11px] uppercase tracking-wide text-muted-foreground">
            连线
          </div>
          <div className="text-sm font-semibold">
            {edge.source} → {edge.target}
          </div>
          <div className="mt-1 font-mono text-[10px] text-muted-foreground">
            {edge.sourceHandle ?? 'out'} → {edge.targetHandle ?? 'in'}
          </div>
        </div>
        <button
          type="button"
          aria-label="删除连线"
          title="删除连线"
          className="rounded border border-destructive/40 p-1.5 text-destructive hover:bg-destructive/10"
          onClick={() => actorRef.send({ type: 'EDGE_REMOVE', id: edge.id })}
        >
          <Trash2 className="size-3.5" />
        </button>
      </div>

      <div>
        <label className={labelClass} htmlFor="inspector-edge-label">
          标签
        </label>
        <input
          id="inspector-edge-label"
          className={fieldClass}
          value={edge.data?.label ?? ''}
          onChange={(event) =>
            update({ label: event.target.value || undefined })
          }
        />
      </div>

      <div>
        <label className={labelClass} htmlFor="inspector-edge-condition">
          条件（JSONata）
        </label>
        <textarea
          id="inspector-edge-condition"
          className={`${fieldClass} font-mono text-xs`}
          rows={4}
          placeholder="例如 vars.score >= 0.8"
          value={edge.data?.condition ?? ''}
          onChange={(event) =>
            update({ condition: event.target.value || undefined })
          }
        />
      </div>

      <div>
        <label className={labelClass} htmlFor="inspector-edge-priority">
          优先级
        </label>
        <input
          id="inspector-edge-priority"
          type="number"
          className={fieldClass}
          value={edge.data?.priority ?? 0}
          onChange={(event) =>
            update({
              priority:
                event.target.value === ''
                  ? undefined
                  : Number(event.target.value),
            })
          }
        />
        <p className="mt-1 text-[10px] text-muted-foreground">
          数字越小越先求值；XOR 分支必须填写条件。
        </p>
      </div>

      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Trash2 className="size-3.5" />
        删除连线不会删除节点。
      </div>
    </div>
  );
}

export function Inspector() {
  const actorRef = useEditorActorRef();
  const doc = useEditorSelector((snapshot) => snapshot.context.doc);
  const selectedNodes = doc.nodes.filter((node) => node.selected);
  const selectedEdges = doc.edges.filter((edge) => edge.selected);
  const total = selectedNodes.length + selectedEdges.length;

  return (
    <aside className="hidden w-80 shrink-0 flex-col overflow-y-auto border-l bg-card/70 lg:flex">
      <div className="border-b px-4 py-3">
        <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Inspector
        </div>
        <div className="mt-0.5 text-[11px] text-muted-foreground">
          {total === 0
            ? '选择节点或连线以编辑属性'
            : `已选择 ${total} 个元素`}
        </div>
      </div>

      <div className="flex-1 p-4">
        {selectedNodes.length === 1 && selectedEdges.length === 0 ? (
          <NodeInspector node={selectedNodes[0]} />
        ) : selectedEdges.length === 1 &&
          selectedNodes.length === 0 ? (
          <EdgeInspector edge={selectedEdges[0]} />
        ) : total > 0 ? (
          <div className="space-y-3">
            <div className="text-sm">
              已选择 {selectedNodes.length} 个节点、{selectedEdges.length}{' '}
              条连线
            </div>
            <button
              type="button"
              aria-label="删除选中"
              title="删除选中"
              className="rounded border border-destructive/40 p-1.5 text-destructive hover:bg-destructive/10"
              onClick={() => actorRef.send({ type: 'REMOVE_SELECTED' })}
            >
              <Trash2 className="size-3.5" />
            </button>
          </div>
        ) : (
          <div className="space-y-3 text-xs text-muted-foreground">
            <p>从节点输出端口拖到空白处，可以创建并自动连接下一个节点。</p>
            <p>拖到已有节点时，会按端口类型和结构规则进行校验。</p>
            <p>`Ctrl/Cmd + Z` 撤销，`Ctrl/Cmd + Shift + Z` 重做。</p>
          </div>
        )}
      </div>
    </aside>
  );
}
