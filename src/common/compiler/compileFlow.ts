import {
  machineToJSON,
  setup,
  type AnyActorLogic,
  type AnyStateMachine,
  type MachineJSON,
} from 'xstate';
import type { ActionRegistry } from '@/common/actions';
import type { FlowContext, FlowDocument, FlowEdge, FlowNode } from '@/common/model';
import {
  evaluateCondition,
  evaluateExpression,
  getPath,
  normalizeExpression,
  setPath,
} from '@/common/expression';
import {
  hasErrors,
  validateFlow,
  type Diagnostic,
} from '@/common/validation';
import {
  analyzeForkJoins,
  type ForkJoinPlan,
} from '@/common/graph';
import { createDemoActors } from './demoActors';

export interface CompileOptions {
  mode?: 'demo' | 'cloud';
  /** Overrides for invoke actor implementations, keyed by `actor:<nodeId>:<stepId>`. */
  actors?: Record<string, AnyActorLogic>;
  /** Custom action registry merged with the built-ins. */
  registry?: ActionRegistry;
  /** Skip document validation (used by tests that build a partial document). */
  skipValidation?: boolean;
  /**
   * Runtime hook invoked whenever a compiled state is entered. Used by the run
   * panel because XState snapshots batch synchronous microsteps.
   */
  onStateEnter?: (nodeId: string) => void;
  /** Per-run overrides merged over declared variable defaults. */
  initialVars?: Record<string, unknown>;
}

export interface CompileBindings {
  guards: string[];
  actions: string[];
  actors: string[];
  delays: string[];
}

export interface CompileResult {
  ok: boolean;
  diagnostics: Diagnostic[];
  machine: AnyStateMachine | null;
  definition: MachineJSON | null;
  bindings: CompileBindings;
}

const EVENT_HANDLE_PREFIX = 'out:event:';
const RESERVED_STATES = ['__error', '__timeout', '__cancelled'] as const;

const RESERVED_STATE_IDS = {
  __error: 'flow_error',
  __timeout: 'flow_timeout',
  __cancelled: 'flow_cancelled',
} as const;

function reservedTarget(
  key: keyof typeof RESERVED_STATE_IDS,
): string {
  return `#${RESERVED_STATE_IDS[key]}`;
}

type StateConfig = Record<string, unknown>;
type TransitionFunction = (args: any) => unknown;

function initialContext(
  doc: FlowDocument,
  overrides?: Record<string, unknown>,
): FlowContext {
  const vars: Record<string, unknown> = {};
  for (const variable of doc.variables) {
    if (variable.defaultValue !== undefined) {
      vars[variable.key] = variable.defaultValue;
    }
  }
  Object.assign(vars, overrides ?? {});

  return {
    runId: '',
    flowId: doc.id,
    vars,
    meta: { startedAt: 0, step: 0 },
  };
}

function childrenOf(doc: FlowDocument, parentId?: string): FlowNode[] {
  return doc.nodes.filter((node) => (node.parentId ?? undefined) === parentId);
}

function sortedEdges(
  doc: FlowDocument,
  nodeId: string,
  handle?: string,
): FlowEdge[] {
  return doc.edges
    .filter(
      (edge) =>
        !edge.data?.disabled &&
        edge.source === nodeId &&
        (handle === undefined || edge.sourceHandle === handle),
    )
    .sort(
      (a, b) =>
        (a.data?.priority ?? 0) - (b.data?.priority ?? 0) ||
        a.id.localeCompare(b.id),
    );
}

function hasCondition(edge: FlowEdge): boolean {
  return Boolean((edge.data?.condition ?? '').trim());
}

function edgeGuard(edge: FlowEdge): ((args: any) => boolean) | undefined {
  const condition = edge.data?.condition?.trim();
  if (!condition) return undefined;
  return ({ context }: any) =>
    evaluateCondition(condition, {
      vars: context?.vars ?? {},
      meta: context?.meta ?? {},
    });
}

type Overrides = Map<string, string>;

interface CompileContext {
  overrides: Overrides;
  /** Fork/join plans keyed by fork node id. */
  plans: Map<string, ForkJoinPlan>;
  /** Real flow node ids; generated regions/join states must not be reported. */
  nodeIds: Set<string>;
}

function parallelStateId(forkId: string): string {
  return `__fork_${forkId}`;
}

function regionStateId(forkId: string, index: number): string {
  return `__region_${forkId}_${index}`;
}

function regionDoneId(forkId: string, index: number): string {
  return `__done_${forkId}_${index}`;
}

function overrideFor(
  overrides: Overrides | undefined,
  nodeId: string,
  handle: string,
): string | undefined {
  return handle === 'out' ? overrides?.get(nodeId) : undefined;
}

function transitionTo(
  edge: FlowEdge,
  assignTo?: string,
  targetOverride?: string,
  valueFrom?: string,
): TransitionFunction {
  const guard = edgeGuard(edge);
  const target = targetOverride ?? edge.target;
  return (args: any) => {
    if (guard && !guard(args)) return undefined;
    const context: Record<string, unknown> = {};
    if (assignTo && args.event && 'output' in args.event) {
      const output = (args.event as { output: unknown }).output;
      const value = valueFrom?.trim()
        ? evaluateExpression(normalizeExpression(valueFrom), {
            vars: args.context?.vars ?? {},
            meta: args.context?.meta ?? {},
            output,
          })
        : output;
      context.vars = setPath(args.context?.vars ?? {}, assignTo, value);
    }
    return Object.keys(context).length > 0
      ? { target, context }
      : { target };
  };
}

function waitEventTransition(
  edge: FlowEdge,
  assignTo?: string,
): TransitionFunction {
  const guard = edgeGuard(edge);
  return (args: any) => {
    if (guard && !guard(args)) return undefined;
    if (!assignTo) return { target: edge.target };
    return {
      target: edge.target,
      context: {
        vars: setPath(
          args.context?.vars ?? {},
          assignTo,
          args.event ?? {},
        ),
      },
    };
  };
}

function transitionsFor(
  doc: FlowDocument,
  nodeId: string,
  handle: string,
  assignTo?: string,
  overrides?: Overrides,
  valueFrom?: string,
): TransitionFunction[] {
  const override = overrideFor(overrides, nodeId, handle);
  if (override) {
    return [
      transitionTo(
        {
          id: `override:${nodeId}`,
          source: nodeId,
          target: override,
          sourceHandle: handle,
          targetHandle: 'in',
          type: 'custom',
        },
        assignTo,
        undefined,
        valueFrom,
      ),
    ];
  }

  return sortedEdges(doc, nodeId, handle).map((edge) =>
    transitionTo(edge, assignTo, undefined, valueFrom),
  );
}

function firstTarget(
  doc: FlowDocument,
  nodeId: string,
  handle: string,
  overrides?: Overrides,
): string | undefined {
  return (
    overrideFor(overrides, nodeId, handle) ??
    sortedEdges(doc, nodeId, handle)[0]?.target
  );
}

function resolveDataSetValue(
  value: unknown,
  vars: Record<string, unknown>,
  meta: Record<string, unknown>,
): unknown {
  if (typeof value !== 'string') return value;
  const wrapped = /^\{\{\s*([\s\S]+?)\s*\}\}$/.exec(value.trim());
  if (!wrapped) return value;
  try {
    return evaluateExpression(wrapped[1] ?? '', { vars, meta });
  } catch {
    return value;
  }
}

function instantEntry(
  steps: FlowNode['data']['execution'],
): TransitionFunction | undefined {
  if (!steps || (steps.kind !== 'instant' && steps.kind !== 'invoke')) {
    return undefined;
  }
  const list = steps.steps ?? [];
  if (list.length === 0) return undefined;

  return ({ context }: any) => {
    let vars = context?.vars ?? {};
    const meta = context?.meta ?? {};
    for (const step of list) {
      if (step.when) {
        const ok = evaluateCondition(step.when, { vars, meta });
        if (!ok) continue;
      }

      const path = step.assignTo ?? step.id;
      if (step.type === 'data.set') {
        vars = setPath(
          vars,
          path,
          resolveDataSetValue(step.config?.value, vars, meta),
        );
      } else if (step.type === 'data.template') {
        vars = setPath(
          vars,
          path,
          String(step.config?.template ?? '').replace(
            /\{\{\s*([\w.]+)\s*\}\}/g,
            (_, key: string) => {
              const path = key.startsWith('vars.') ? key.slice(5) : key;
              const value = getPath(vars, path);
              return value == null ? '' : String(value);
            },
          ),
        );
      }
    }

    return { context: { vars } };
  };
}

function endEntry(outcome: 'success' | 'failure'): TransitionFunction {
  return ({ context }: any) => ({
    context: {
      meta: { ...(context?.meta ?? {}), outcome },
    },
  });
}

function errorEntry(label: string): TransitionFunction {
  return ({ context, event }: any) => {
    const message = event?.error?.message ?? event?.error ?? label;
    return {
      context: {
        vars: {
          ...(context?.vars ?? {}),
          error: message,
        },
        meta: {
          ...(context?.meta ?? {}),
          outcome: 'failure',
        },
      },
    };
  };
}

function gateEvaluator(node: FlowNode): ((args: any) => boolean) | null {
  const operands = node.data.gate?.operands ?? [];
  if (operands.length === 0) return null;

  return ({ context }: any) => {
    const scope = {
      vars: context?.vars ?? {},
      meta: context?.meta ?? {},
    };
    const results = operands.map((operand) =>
      evaluateCondition(operand, scope),
    );
    switch (node.type) {
      case 'logic-and':
        return results.every(Boolean);
      case 'logic-or':
        return results.some(Boolean);
      case 'logic-not':
        return !results[0];
      default:
        return false;
    }
  };
}

function buildLogicState(doc: FlowDocument, node: FlowNode): StateConfig {
  if (node.type === 'logic-xor') {
    const branches = sortedEdges(doc, node.id).filter(
      (edge) => edge.sourceHandle !== 'out:else',
    );
    const elseEdge = sortedEdges(doc, node.id, 'out:else')[0];
    const always: TransitionFunction[] = branches.map((edge) =>
      transitionTo(edge),
    );
    if (elseEdge) {
      always.push(() => ({ target: elseEdge.target }));
    }
    return always.length > 0
      ? { always }
      : { type: 'final' };
  }

  const evaluator = gateEvaluator(node);
  const trueEdge = sortedEdges(doc, node.id, 'out:true')[0];
  const falseEdge = sortedEdges(doc, node.id, 'out:false')[0];
  const always: TransitionFunction[] = [];

  if (trueEdge) {
    always.push((args: any) =>
      !evaluator || evaluator(args)
        ? { target: trueEdge.target }
        : undefined,
    );
  }
  if (falseEdge) {
    always.push((args: any) =>
      evaluator && !evaluator(args)
        ? { target: falseEdge.target }
        : undefined,
    );
  }

  return always.length > 0 ? { always } : { type: 'final' };
}

function buildWaitState(
  doc: FlowDocument,
  node: FlowNode,
  entry: TransitionFunction | undefined,
  overrides?: Overrides,
): StateConfig {
  const execution = node.data.execution;
  if (execution?.kind !== 'wait') return { type: 'final' };

  const state: StateConfig = {};
  if (entry) state.entry = entry;

  const wait = execution.wait;

  if (wait.kind === 'delay') {
    const target = firstTarget(doc, node.id, 'out', overrides);
    state.after = {
      [Math.max(0, wait.durationMs)]: target
        ? { target }
        : { target: reservedTarget('__timeout') },
    };
    return state;
  }

  const on: Record<string, unknown> = {};
  for (const edge of sortedEdges(doc, node.id)) {
    const handle = edge.sourceHandle ?? '';
    if (!handle.startsWith(EVENT_HANDLE_PREFIX)) continue;
    const eventName = handle.slice(EVENT_HANDLE_PREFIX.length);
    if (!eventName) continue;
    const assignTo = wait.events.find((event) => event.name === eventName)
      ?.assignTo;
    const transition = waitEventTransition(edge, assignTo);
    const current = on[eventName];
    on[eventName] = current
      ? Array.isArray(current)
        ? [...current, transition]
        : [current, transition]
      : transition;
  }

  if (Object.keys(on).length > 0) state.on = on;

  const timeout = wait.timeoutMs;
  if (timeout && timeout > 0) {
    const target =
      firstTarget(doc, node.id, 'out:timeout', overrides) ??
      reservedTarget('__timeout');
    state.after = { [timeout]: { target } };
  }

  if (!state.on && !state.after) state.type = 'final';
  return state;
}

function buildTaskState(
  doc: FlowDocument,
  node: FlowNode,
  overrides?: Overrides,
): StateConfig {
  const execution = node.data.execution ?? { kind: 'instant' as const };
  const entry = instantEntry(execution);

  if (execution.kind === 'final') {
    return { type: 'final', entry: endEntry(execution.outcome) };
  }

  if (execution.kind === 'wait') {
    return buildWaitState(doc, node, entry, overrides);
  }

  if (execution.kind === 'invoke') {
    const src = `actor:${node.id}:${execution.invoke.id}`;
    const onDone = transitionsFor(
      doc,
      node.id,
      'out',
      execution.invoke.assignTo ?? node.id,
      overrides,
      execution.invoke.valueFrom,
    );
    const errorTarget =
      firstTarget(doc, node.id, 'out:error', overrides) ??
      reservedTarget('__error');
    const state: StateConfig = {
      invoke: {
        id: src,
        src,
        input: ({ context }: any) => ({
          nodeId: node.id,
          flowId: context?.flowId ?? '',
          step: execution.invoke,
          vars: context?.vars ?? {},
          retry: execution.retry,
        }),
        onDone: onDone.length === 1 ? onDone[0] : onDone,
        onError: ({ context, event }: any) => ({
          target: errorTarget,
          context: {
            vars: {
              ...(context?.vars ?? {}),
              [`${node.id}Error`]:
                (event as { error?: { message?: string } })?.error?.message ??
                '动作执行失败',
            },
            meta: {
              ...(context?.meta ?? {}),
              outcome: 'failure',
              errorNodeId: node.id,
            },
          },
        }),
      },
    };
    if (entry) state.entry = entry;
    return state;
  }

  const always = transitionsFor(doc, node.id, 'out', undefined, overrides);
  const state: StateConfig = {};
  if (entry) state.entry = entry;
  if (always.length > 0) state.always = always;
  else state.type = 'final';
  return state;
}

function buildSubflowState(
  doc: FlowDocument,
  node: FlowNode,
  ctx: CompileContext,
): StateConfig {
  const children = childrenOf(doc, node.id);
  const start = children.find((child) => child.type === 'start');
  const state: StateConfig = {};

  if (start) {
    state.initial = start.id;
    state.states = buildLevel(doc, node.id, ctx);
  } else {
    state.type = 'final';
  }

  const onDone = transitionsFor(doc, node.id, 'out', undefined, ctx.overrides);
  if (onDone.length > 0) {
    state.onDone = onDone.length === 1 ? onDone[0] : onDone;
  }

  const errorTarget = firstTarget(doc, node.id, 'out:error', ctx.overrides);
  if (errorTarget) {
    state.onError = () => ({ target: errorTarget });
  }

  const entry = instantEntry(node.data.execution);
  if (entry) state.entry = entry;

  return state;
}

function buildState(
  doc: FlowDocument,
  node: FlowNode,
  ctx: CompileContext,
): StateConfig {
  const { overrides } = ctx;
  // Skipped task/subflow nodes act as pass-through states: keep the node (and
  // its config) but do not run actions, waits or children.
  if (
    node.data.ui?.skip &&
    (node.type === 'task' || node.type === 'subflow')
  ) {
    const target =
      firstTarget(doc, node.id, 'out', overrides) ??
      firstTarget(doc, node.id, 'out:timeout', overrides) ??
      sortedEdges(doc, node.id)[0]?.target;
    return target ? { always: { target } } : { type: 'final' };
  }

  switch (node.type) {
    case 'start': {
      const always = transitionsFor(
        doc,
        node.id,
        'out',
        undefined,
        overrides,
      );
      return always.length > 0 ? { always } : { type: 'final' };
    }
    case 'end': {
      const outcome =
        node.data.execution?.kind === 'final'
          ? node.data.execution.outcome
          : 'success';
      return { type: 'final', entry: endEntry(outcome) };
    }
    case 'subflow':
      return buildSubflowState(doc, node, ctx);
    case 'logic-and':
    case 'logic-or':
    case 'logic-xor':
    case 'logic-not':
      return buildLogicState(doc, node);
    case 'task':
    default:
      return buildTaskState(doc, node, overrides);
  }
}

function buildParallelState(
  doc: FlowDocument,
  plan: ForkJoinPlan,
  ctx: CompileContext,
): StateConfig {
  const byId = new Map(doc.nodes.map((node) => [node.id, node]));
  const regions: Record<string, StateConfig> = {};

  for (let index = 0; index < plan.branches.length; index += 1) {
    const branch = plan.branches[index]!;
    const states: Record<string, StateConfig> = {};
    for (const id of branch) {
      const node = byId.get(id);
      if (!node) continue;
      states[id] = { id, ...buildState(doc, node, ctx) };
    }
    const doneId = regionDoneId(plan.forkId, index);
    states[doneId] = { id: doneId, type: 'final' };
    regions[regionStateId(plan.forkId, index)] = {
      id: regionStateId(plan.forkId, index),
      initial: branch[0],
      states,
    };
  }

  const state: StateConfig = {
    id: parallelStateId(plan.forkId),
    type: 'parallel',
    states: regions,
  };
  if (plan.kind === 'and') {
    // Every region must reach its final state before the join is entered.
    state.onDone = { target: `#${plan.joinId}` };
  }
  // OR joins are handled by the branch tails targeting `#<joinId>` directly:
  // the first region to finish exits the parallel state and wins the race.
  return state;
}

function buildLevel(
  doc: FlowDocument,
  parentId: string | undefined,
  ctx: CompileContext,
): Record<string, StateConfig> {
  const byId = new Map(doc.nodes.map((node) => [node.id, node]));
  const parent = parentId ?? undefined;
  const levelPlans = [...ctx.plans.values()].filter(
    (plan) => (byId.get(plan.forkId)?.parentId ?? undefined) === parent,
  );
  const branchIds = new Set<string>();
  for (const plan of levelPlans) {
    for (const branch of plan.branches) {
      for (const id of branch) branchIds.add(id);
    }
  }

  const states: Record<string, StateConfig> = {};
  for (const node of childrenOf(doc, parentId)) {
    if (branchIds.has(node.id)) continue;
    states[node.id] = { id: node.id, ...buildState(doc, node, ctx) };
  }
  for (const plan of levelPlans) {
    const id = parallelStateId(plan.forkId);
    states[id] = buildParallelState(doc, plan, ctx);
  }
  return states;
}

function collectBindings(doc: FlowDocument): CompileBindings {
  const guards: string[] = [];
  const actions: string[] = [];
  const actors: string[] = [];
  const delays: string[] = [];

  for (const node of doc.nodes) {
    if (node.data.ui?.skip && (node.type === 'task' || node.type === 'subflow')) {
      continue;
    }
    const execution = node.data.execution;
    if (execution) {
      const steps =
        execution.kind === 'invoke' || execution.kind === 'instant'
          ? execution.steps ?? []
          : [];
      for (const step of steps) {
        actions.push(`action:${node.id}:${step.id}`);
      }
      if (execution.kind === 'invoke') {
        actors.push(`actor:${node.id}:${execution.invoke.id}`);
        actions.push(`action:${node.id}:${execution.invoke.id}`);
      }
      if (execution.kind === 'wait') {
        const wait = execution.wait;
        if (wait.kind === 'delay') {
          delays.push(`${node.id}:delay`);
        } else if (wait.timeoutMs) {
          delays.push(`${node.id}:timeout`);
        }
      }
    }

    if (node.type.startsWith('logic-')) {
      guards.push(`guard:${node.id}`);
    }
  }

  for (const edge of doc.edges) {
    if (hasCondition(edge)) {
      guards.push(`guard:${edge.source}:${edge.sourceHandle ?? 'out'}:${edge.id}`);
    }
  }

  return {
    guards: [...new Set(guards)],
    actions: [...new Set(actions)],
    actors: [...new Set(actors)],
    delays: [...new Set(delays)],
  };
}

function emptyBindings(): CompileBindings {
  return { guards: [], actions: [], actors: [], delays: [] };
}

/**
 * Maps a fork/join region onto a deterministic execution order. AND joins run
 * every branch and then enter the join; OR joins only run the first branch.
 */
function instrumentStates(
  states: Record<string, StateConfig>,
  onStateEnter: (nodeId: string) => void,
  nodeIds: Set<string>,
): void {
  for (const [key, state] of Object.entries(states)) {
    if (nodeIds.has(key)) {
      const original = state.entry as
        | ((args: any) => unknown)
        | undefined;
      state.entry = (args: any) => {
        onStateEnter(key);
        return original ? original(args) : undefined;
      };
    }

    const children = state.states as
      | Record<string, StateConfig>
      | undefined;
    if (children) instrumentStates(children, onStateEnter, nodeIds);
  }
}

/**
 * Fork nodes enter a generated parallel state. Branch tails either finish their
 * region (AND) or jump straight to the join (OR, first region wins).
 */
function buildExecutionOverrides(plans: ForkJoinPlan[]): Overrides {
  const overrides: Overrides = new Map();

  for (const plan of plans) {
    overrides.set(plan.forkId, parallelStateId(plan.forkId));

    for (let index = 0; index < plan.branches.length; index += 1) {
      const branch = plan.branches[index]!;
      const tail = branch[branch.length - 1];
      if (!tail) continue;
      overrides.set(
        tail,
        plan.kind === 'and'
          ? regionDoneId(plan.forkId, index)
          : `#${plan.joinId}`,
      );
    }
  }

  return overrides;
}

export function compileFlow(
  doc: FlowDocument,
  options: CompileOptions = {},
): CompileResult {
  const diagnostics = options.skipValidation
    ? []
    : validateFlow(doc, {
        mode: options.mode,
        registry: options.registry,
      });
  const bindings = collectBindings(doc);

  if (hasErrors(diagnostics)) {
    return {
      ok: false,
      diagnostics,
      machine: null,
      definition: null,
      bindings,
    };
  }

  const forkJoin = analyzeForkJoins(doc);
  const overrides = buildExecutionOverrides(forkJoin.plans);
  const ctx: CompileContext = {
    overrides,
    plans: new Map(forkJoin.plans.map((plan) => [plan.forkId, plan])),
    nodeIds: new Set(doc.nodes.map((node) => node.id)),
  };

  const starts = childrenOf(doc).filter((node) => node.type === 'start');
  const rootStart = starts[0];
  if (!rootStart) {
    diagnostics.push({
      code: 'E_START_MISSING',
      severity: 'error',
      message: '根流程缺少 start 节点',
    });
    return {
      ok: false,
      diagnostics,
      machine: null,
      definition: null,
      bindings,
    };
  }

  const actors =
    options.mode === 'cloud'
      ? options.actors ?? {}
      : {
          ...createDemoActors(doc, options.registry),
          ...(options.actors ?? {}),
        };

  const config = {
    id: `flow_${doc.id}`,
    initial: rootStart.id,
    context: initialContext(doc, options.initialVars),
    states: {
      ...buildLevel(doc, undefined, ctx),
      ...Object.fromEntries(
        RESERVED_STATES.map((key) => [
          key,
          {
            id: RESERVED_STATE_IDS[key],
            type: 'final',
            entry:
              key === '__error'
                ? errorEntry('流程执行失败')
                : endEntry('failure'),
          },
        ]),
      ),
    },
  };

  try {
    if (options.onStateEnter) {
      instrumentStates(
        config.states as Record<string, StateConfig>,
        options.onStateEnter,
        ctx.nodeIds,
      );
    }
    const machine = setup({ actors }).createMachine(config as any) as AnyStateMachine;
    const definition = machineToJSON(machine);
    return {
      ok: true,
      diagnostics,
      machine,
      definition,
      bindings,
    };
  } catch (error) {
    diagnostics.push({
      code: 'E_COMPILE',
      severity: 'error',
      message:
        error instanceof Error ? error.message : '无法生成 XState 状态机',
    });
    return {
      ok: false,
      diagnostics,
      machine: null,
      definition: null,
      bindings,
    };
  }
}

export { emptyBindings };
