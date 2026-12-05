import { createAsyncLogic, type AnyActorLogic } from 'xstate';
import {
  defaultActionRegistry,
  type ActionRegistry,
} from '@/common/actions';
import type { ActionStep, FlowDocument, RetryPolicy } from '@/common/model';

export interface DemoActorInput {
  nodeId: string;
  flowId?: string;
  step: ActionStep;
  vars: Record<string, unknown>;
  retry?: RetryPolicy;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new Error('已取消'));
      },
      { once: true },
    );
  });
}

export function createDemoActor(
  fallbackStep: ActionStep,
  registry: ActionRegistry = defaultActionRegistry,
): AnyActorLogic {
  return createAsyncLogic({
    id: `actor:${fallbackStep.id}`,
    run: async ({ input, signal }) => {
      const data = input as DemoActorInput | undefined;
      const step = data?.step ?? fallbackStep;
      const definition = registry.get(step.type);
      if (!definition) {
        throw new Error(`动作 "${step.type}" 未注册`);
      }

      const rawConfig = step.config ?? {};
      const config = definition.schema.parse(rawConfig) as Record<
        string,
        unknown
      >;

      const latency = Number(config.demoLatencyMs ?? 0);
      if (latency > 0) await sleep(latency, signal);

      const retry = data?.retry;
      const attempts = Math.max(1, retry?.maxAttempts ?? 1);
      let lastError: unknown;

      for (let attempt = 1; attempt <= attempts; attempt += 1) {
        try {
          const demoError = config.demoError;
          if (demoError) {
            throw new Error(
              typeof demoError === 'string' ? demoError : 'Demo 动作失败',
            );
          }

          const output = await definition.execute({
            config: config as never,
            vars: data?.vars ?? {},
            meta: {
              runId: '',
              flowId: data?.flowId ?? '',
              nodeId: data?.nodeId ?? '',
              stepId: step.id,
            },
            signal,
          });
          return output.value;
        } catch (error) {
          lastError = error;
          if (attempt >= attempts) break;
          const backoff = Math.max(0, retry?.backoffMs ?? 0);
          const factor = retry?.factor ?? 2;
          await sleep(backoff * factor ** (attempt - 1), signal);
        }
      }

      throw lastError instanceof Error ? lastError : new Error('动作执行失败');
    },
  }) as AnyActorLogic;
}

/** Builds mock actor implementations for every invoke step in the document. */
export function createDemoActors(
  doc: FlowDocument,
  registry: ActionRegistry = defaultActionRegistry,
): Record<string, AnyActorLogic> {
  const actors: Record<string, AnyActorLogic> = {};

  for (const node of doc.nodes) {
    if (node.data.ui?.skip && node.type === 'task') continue;
    const invoke = node.data.execution;
    if (invoke?.kind !== 'invoke') continue;
    const src = `actor:${node.id}:${invoke.invoke.id}`;
    actors[src] = createDemoActor(invoke.invoke, registry);
  }

  return actors;
}
