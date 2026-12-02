import { Plus, Trash2, Ungroup } from 'lucide-react';
import {
  getHandles,
  NODE_TYPE_LABELS,
  type EdgeData,
  type FlowEdge,
  type FlowNode,
  type FlowNodeData,
} from '@/core/model';
import { useEditorActorRef, useEditorSelector } from '@/stores';
import { ExpressionEditor } from './ExpressionEditor';
import { VariablesPanel } from './VariablesPanel';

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

function literalText(value: unknown): string {
  if (value === undefined) return '';
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function parseLiteral(text: string): unknown {
  if (text.trim() === '') return '';
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function NodeWritesEditor({
  node,
  update,
}: {
  node: FlowNode;
  update: (data: Partial<FlowNodeData>) => void;
}) {
  const execution = node.data.execution;
  if (!execution) return null;

  if (execution.kind === 'invoke') {
    return (
      <div>
        <label className={labelClass} htmlFor="inspector-invoke-assign">
          输出写入 vars
        </label>
        <input
          id="inspector-invoke-assign"
          className={`${fieldClass} font-mono text-xs`}
          placeholder={`默认 vars.${node.id}`}
          value={execution.invoke.assignTo ?? ''}
          onChange={(event) =>
            update({
              execution: {
                ...execution,
                invoke: {
                  ...execution.invoke,
                  assignTo: event.target.value || undefined,
                },
              },
            })
          }
        />
        <p className="mt-1 text-[10px] text-muted-foreground">
          动作输出会写入该路径；留空时写入 vars.&lt;nodeId&gt;。
        </p>
      </div>
    );
  }

  if (execution.kind !== 'instant') return null;
  const steps = execution.steps ?? [];

  const setSteps = (next: typeof steps) => {
    update({ execution: { ...execution, steps: next } });
  };

  return (
    <div>
      <div className="flex items-center justify-between">
        <div className={labelClass}>写入变量（运行节点时）</div>
        <button
          type="button"
          aria-label="添加赋值步骤"
          title="添加赋值步骤"
          className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
          onClick={() => {
            let index = steps.length + 1;
            while (steps.some((step) => step.id === `set${index}`)) {
              index += 1;
            }
            setSteps([
              ...steps,
              {
                id: `set${index}`,
                type: 'data.set',
                config: { value: '' },
                assignTo: '',
              },
            ]);
          }}
        >
          <Plus className="size-3.5" />
        </button>
      </div>

      <div className="mt-1 space-y-2">
        {steps.length === 0 && (
          <p className="text-[10px] text-muted-foreground">
            暂无写入步骤。添加后，节点进入时会按顺序写入 vars。
          </p>
        )}
        {steps.map((step) => (
          <div
            key={step.id}
            className="space-y-1 rounded border border-border bg-muted/20 p-1.5"
          >
            <div className="flex items-center justify-between">
              <span className="font-mono text-[10px] text-muted-foreground">
                {step.type}
              </span>
              <button
                type="button"
                aria-label={`删除步骤 ${step.id}`}
                title="删除步骤"
                className="rounded p-0.5 text-destructive hover:bg-destructive/10"
                onClick={() =>
                  setSteps(steps.filter((item) => item.id !== step.id))
                }
              >
                <Trash2 className="size-3" />
              </button>
            </div>
            <input
              aria-label="写入路径"
              className={`${fieldClass} font-mono text-[11px]`}
              placeholder={`默认 vars.${step.id}`}
              value={step.assignTo ?? ''}
              onChange={(event) =>
                setSteps(
                  steps.map((item) =>
                    item.id === step.id
                      ? {
                          ...item,
                          assignTo: event.target.value || undefined,
                        }
                      : item,
                  ),
                )
              }
            />
            {step.type === 'data.template' ? (
              <textarea
                aria-label="模板"
                className={`${fieldClass} font-mono text-[11px]`}
                rows={2}
                placeholder="例如 {{ vars.topic }}"
                value={String(step.config?.template ?? '')}
                onChange={(event) =>
                  setSteps(
                    steps.map((item) =>
                      item.id === step.id
                        ? {
                            ...item,
                            config: {
                              ...item.config,
                              template: event.target.value,
                            },
                          }
                        : item,
                    ),
                  )
                }
              />
            ) : step.type === 'data.set' ? (
              <input
                aria-label="写入值"
                className={`${fieldClass} font-mono text-[11px]`}
                placeholder="JSON 或文本"
                value={literalText(step.config?.value)}
                onChange={(event) =>
                  setSteps(
                    steps.map((item) =>
                      item.id === step.id
                        ? {
                            ...item,
                            config: {
                              ...item.config,
                              value: parseLiteral(event.target.value),
                            },
                          }
                        : item,
                    ),
                  )
                }
              />
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}

function NodeInspector({ node }: { node: FlowNode }) {
  const actorRef = useEditorActorRef();
  const edges = useEditorSelector((snapshot) => snapshot.context.doc.edges);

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
      </div>

      {node.type === 'task' && (
        <NodeWritesEditor node={node} update={update} />
      )}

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
          {node.type !== 'logic-xor' && (
            <ExpressionEditor
              id="inspector-logic-operands"
              label="条件表达式（JSONata 子集，每行一个）"
              multiline
              rows={5}
              placeholder="例如 vars.score >= 0.8"
              value={(node.data.gate?.operands ?? []).join('\n')}
              onChange={(value) =>
                update({
                  gate: {
                    operands: value
                      .split('\n')
                      .map((line) => line.trim())
                      .filter(Boolean),
                    branches: node.data.gate?.branches,
                  },
                })
              }
            />
          )}
          {node.type === 'logic-xor' && (
            <div className="mt-3 space-y-2">
              <div className={labelClass}>分支端口</div>
              {(node.data.gate?.branches ?? []).map((branch) => {
                const handleId = `out:branch:${branch.key}`;
                const connected = edges.some(
                  (edge) =>
                    edge.source === node.id && edge.sourceHandle === handleId,
                );
                return (
                  <div
                    key={branch.key}
                    className="flex items-center gap-1 rounded bg-muted/30 px-2 py-1"
                  >
                    <span className="font-mono text-[10px] text-muted-foreground">
                      {handleId}
                    </span>
                    <button
                      type="button"
                      aria-label={`删除分支 ${branch.key}`}
                      title={connected ? '请先删除该分支上的连线' : '删除分支'}
                      disabled={connected}
                      className="ml-auto rounded p-0.5 text-destructive hover:bg-destructive/10 disabled:opacity-30"
                      onClick={() =>
                        update({
                          gate: {
                            operands: node.data.gate?.operands ?? [],
                            branches: (node.data.gate?.branches ?? []).filter(
                              (item) => item.key !== branch.key,
                            ),
                          },
                        })
                      }
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                );
              })}
              <button
                type="button"
                className="w-full rounded border border-dashed border-border py-1 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
                onClick={() => {
                  const existing = node.data.gate?.branches ?? [];
                  let index = existing.length + 1;
                  while (
                    existing.some((item) => item.key === `branch${index}`)
                  ) {
                    index += 1;
                  }
                  const key = `branch${index}`;
                  update({
                    gate: {
                      operands: node.data.gate?.operands ?? [],
                      branches: [
                        ...existing,
                        { key, label: `分支 ${index}` },
                      ],
                    },
                  });
                }}
              >
                + 添加分支端口
              </button>
              <p className="text-[10px] text-muted-foreground">
                分支条件配置在连线上；out:else 为兜底分支。
              </p>
            </div>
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

      <ExpressionEditor
        id="inspector-edge-condition"
        label="条件（JSONata 子集）"
        rows={4}
        placeholder="例如 vars.score >= 0.8"
        value={edge.data?.condition ?? ''}
        onChange={(value) => update({ condition: value || undefined })}
      />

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
          数字越小越先求值；XOR 分支必须填写条件，start/task
          有多条 out 出边时除兜底外也都要填写条件。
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
          <div className="space-y-4">
            <VariablesPanel editable />
            <div className="space-y-2 border-t pt-3 text-xs text-muted-foreground">
              <p>从节点输出端口拖到空白处，可以创建并自动连接下一个节点。</p>
              <p>拖到已有节点时，会按端口类型和结构规则进行校验。</p>
              <p>选中连线可在 Inspector 填写 JSONata 条件；逻辑节点的条件在节点属性中。</p>
              <p>`Ctrl/Cmd + Z` 撤销，`Ctrl/Cmd + Shift + Z` 重做。</p>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
