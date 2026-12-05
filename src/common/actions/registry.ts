import type { ActionStep } from '@/common/model';
import { builtinActions } from './builtin';
import type {
  ActionCategory,
  ActionDefinition,
  ActionRegistry,
} from './types';

export function createActionRegistry(
  extra: ActionDefinition[] = [],
): ActionRegistry {
  const registry: ActionRegistry = new Map();
  for (const definition of [...builtinActions, ...extra]) {
    registry.set(definition.type, definition);
  }
  return registry;
}

export const defaultActionRegistry: ActionRegistry = createActionRegistry();

export function getActionDefinition(
  type: string,
  registry: ActionRegistry = defaultActionRegistry,
): ActionDefinition | undefined {
  return registry.get(type);
}

export function listActions(
  registry: ActionRegistry = defaultActionRegistry,
  category?: ActionCategory,
): ActionDefinition[] {
  return [...registry.values()]
    .filter((definition) => !category || definition.category === category)
    .sort(
      (a, b) =>
        a.category.localeCompare(b.category) || a.label.localeCompare(b.label),
    );
}

export interface ActionStepValidation {
  ok: boolean;
  message?: string;
}

export function validateActionStep(
  step: ActionStep,
  options: {
    registry?: ActionRegistry;
    mode?: 'demo' | 'cloud';
    requireSync?: boolean;
    requireAsync?: boolean;
  } = {},
): ActionStepValidation {
  const registry = options.registry ?? defaultActionRegistry;
  const mode = options.mode ?? 'demo';
  const definition = registry.get(step.type);

  if (!definition) {
    return {
      ok: false,
      message: `动作 "${step.type}" 未在注册表中`,
    };
  }

  if (mode === 'demo' && definition.availability === 'cloud') {
    return {
      ok: false,
      message: `动作 "${step.type}" 仅在 Cloud 模式可用`,
    };
  }
  if (mode === 'cloud' && definition.availability === 'demo') {
    return {
      ok: false,
      message: `动作 "${step.type}" 仅在 Demo 模式可用`,
    };
  }

  if (options.requireSync && !definition.sync) {
    return {
      ok: false,
      message: `"${step.type}" 是异步动作，不能放在 instant 步骤中`,
    };
  }
  if (options.requireAsync && definition.sync) {
    return {
      ok: false,
      message: `"${step.type}" 是同步动作，不能作为 invoke 动作`,
    };
  }

  const result = definition.schema.safeParse(step.config ?? {});
  if (!result.success) {
    const message = result.error.issues
      .map((issue) => `${issue.path.join('.') || 'config'}: ${issue.message}`)
      .join('; ');
    return { ok: false, message: `动作配置无效：${message}` };
  }

  return { ok: true };
}
