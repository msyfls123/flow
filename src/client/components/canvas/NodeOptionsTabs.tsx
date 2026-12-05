import type { FlowNode, FlowNodeData } from '@/common/model';
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/client/components/ui/tabs';
import { VarsInput } from './VarsInput';

const fieldClass =
  'w-full rounded border border-border bg-background px-1.5 py-1 text-[11px] outline-none focus:border-ring';

/**
 * Execution options for a node. Skip applies to any task/subflow; retry and
 * execution condition only apply to invoke executions.
 */
export function NodeOptionsTabs({
  node,
  update,
}: {
  node: FlowNode;
  update: (data: Partial<FlowNodeData>) => void;
}) {
  const execution = node.data.execution;
  const invoke =
    node.type === 'task' && execution?.kind === 'invoke' ? execution : null;

  const unavailable = (
    <p className="text-[10px] text-muted-foreground">
      仅 invoke 动作支持该选项。
    </p>
  );

  return (
    <div className="rounded border border-border bg-muted/20 p-2">
      <Tabs defaultValue="skip">
        <TabsList className="w-full">
          <TabsTrigger value="skip" className="flex-1">
            跳过执行
          </TabsTrigger>
          <TabsTrigger value="retry" className="flex-1">
            重试
          </TabsTrigger>
          <TabsTrigger value="when" className="flex-1">
            执行条件
          </TabsTrigger>
        </TabsList>

        <TabsContent value="skip">
          <label className="flex items-center gap-2 text-[11px]">
            <input
              type="checkbox"
              checked={Boolean(node.data.ui?.skip)}
              onChange={(event) =>
                update({
                  ui: { ...node.data.ui, skip: event.target.checked },
                })
              }
            />
            跳过执行
          </label>
          <p className="mt-1 text-[10px] text-muted-foreground">
            运行时直接通过该节点，不执行动作、等待或子流程。
          </p>
        </TabsContent>

        <TabsContent value="retry">
          {invoke ? (
            <div className="space-y-1.5">
              <label className="flex items-center gap-2 text-[11px]">
                <input
                  type="checkbox"
                  checked={Boolean(invoke.retry)}
                  onChange={(event) =>
                    update({
                      execution: {
                        ...invoke,
                        retry: event.target.checked
                          ? { maxAttempts: 3, backoffMs: 1000, factor: 2 }
                          : undefined,
                      },
                    })
                  }
                />
                启用重试
              </label>
              {invoke.retry && (
                <div className="grid grid-cols-3 gap-1">
                  <label className="space-y-0.5 text-[10px] text-muted-foreground">
                    <span>最大次数</span>
                    <input
                      type="number"
                      aria-label="最大尝试次数"
                      className={fieldClass}
                      value={invoke.retry.maxAttempts}
                      onChange={(event) =>
                        update({
                          execution: {
                            ...invoke,
                            retry: {
                              ...invoke.retry!,
                              maxAttempts: Math.max(
                                1,
                                Number(event.target.value) || 1,
                              ),
                            },
                          },
                        })
                      }
                    />
                  </label>
                  <label className="space-y-0.5 text-[10px] text-muted-foreground">
                    <span>退避 ms</span>
                    <input
                      type="number"
                      aria-label="退避毫秒"
                      className={fieldClass}
                      value={invoke.retry.backoffMs}
                      onChange={(event) =>
                        update({
                          execution: {
                            ...invoke,
                            retry: {
                              ...invoke.retry!,
                              backoffMs: Math.max(
                                0,
                                Number(event.target.value) || 0,
                              ),
                            },
                          },
                        })
                      }
                    />
                  </label>
                  <label className="space-y-0.5 text-[10px] text-muted-foreground">
                    <span>倍数</span>
                    <input
                      type="number"
                      aria-label="退避倍数"
                      className={fieldClass}
                      value={invoke.retry.factor ?? 2}
                      onChange={(event) =>
                        update({
                          execution: {
                            ...invoke,
                            retry: {
                              ...invoke.retry!,
                              factor: Math.max(
                                1,
                                Number(event.target.value) || 1,
                              ),
                            },
                          },
                        })
                      }
                    />
                  </label>
                </div>
              )}
            </div>
          ) : (
            unavailable
          )}
        </TabsContent>

        <TabsContent value="when">
          {invoke ? (
            <VarsInput
              mode="expression"
              ariaLabel="执行条件"
              placeholder="例如 vars.ready == true"
              value={invoke.invoke.when ?? ''}
              onChange={(next) =>
                update({
                  execution: {
                    ...invoke,
                    invoke: {
                      ...invoke.invoke,
                      when: next || undefined,
                    },
                  },
                })
              }
            />
          ) : (
            unavailable
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
