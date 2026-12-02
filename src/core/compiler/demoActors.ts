import { createAsyncLogic, type AnyActorLogic } from 'xstate';
import type { ActionStep, FlowDocument } from '@/core/model';

export interface DemoActorInput {
  nodeId: string;
  step: ActionStep;
  vars: Record<string, unknown>;
}

function demoOutput(step: ActionStep): unknown {
  const config = step.config ?? {};
  switch (step.type) {
    case 'ai.complete':
      return {
        text:
          typeof config.demoOutput === 'string'
            ? config.demoOutput
            : `示例补全：${String(config.prompt ?? step.id)}`,
        model: String(config.model ?? 'demo-model'),
      };
    case 'ai.classify':
      return {
        label: String(config.demoLabel ?? 'example'),
        score: Number(config.demoScore ?? 0.92),
      };
    case 'r2.getObject':
      return {
        key: String(config.key ?? `${step.id}/object.json`),
        body: config.demoBody ?? null,
      };
    case 'r2.putObject':
      return {
        key: String(config.key ?? `${step.id}/object.json`),
        etag: 'demo-etag',
        size: 0,
      };
    case 'email.send':
      return {
        ok: true,
        to: config.to ?? 'demo@example.com',
        messageId: `demo-${step.id}`,
      };
    case 'http.request':
      return {
        status: Number(config.demoStatus ?? 200),
        body: config.demoBody ?? { ok: true },
      };
    case 'data.validate':
      return { ok: true };
    default:
      return config.demoOutput ?? { ok: true };
  }
}

export function createDemoActor(step: ActionStep): AnyActorLogic {
  return createAsyncLogic({
    id: `actor:${step.id}`,
    run: async ({ input, signal }) => {
      const data = input as DemoActorInput;
      const config = data?.step?.config ?? step.config ?? {};
      const latency = Number(config.demoLatencyMs ?? 0);

      if (latency > 0) {
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(resolve, latency);
          signal.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(new Error('已取消'));
          });
        });
      }

      const demoError = config.demoError;
      if (demoError) {
        throw new Error(
          typeof demoError === 'string' ? demoError : 'Demo 动作失败',
        );
      }

      return demoOutput(step);
    },
  }) as AnyActorLogic;
}

/** Builds mock actor implementations for every invoke step in the document. */
export function createDemoActors(
  doc: FlowDocument,
): Record<string, AnyActorLogic> {
  const actors: Record<string, AnyActorLogic> = {};

  for (const node of doc.nodes) {
    const invoke = node.data.execution;
    if (invoke?.kind !== 'invoke') continue;
    const src = `actor:${node.id}:${invoke.invoke.id}`;
    actors[src] = createDemoActor(invoke.invoke);
  }

  return actors;
}
