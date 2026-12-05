import type { Node } from '@xyflow/react';
import type { PortSpec } from './port';

export type FlowNodeType =
  | 'start'
  | 'end'
  | 'task'
  | 'subflow'
  | 'logic-and'
  | 'logic-or'
  | 'logic-xor'
  | 'logic-not';

export type ActionType =
  | 'ai.complete'
  | 'ai.classify'
  | 'r2.putObject'
  | 'r2.getObject'
  | 'email.send'
  | 'http.request'
  | 'data.set'
  | 'data.template'
  | 'data.validate'
  | (string & {});

export interface ActionStep {
  id: string;
  type: ActionType;
  config: Record<string, unknown>;
  /** Destination path in `vars` for the written value. */
  assignTo?: string;
  /**
   * Optional JSONata expression selecting the value to write. Invoke scope adds
   * `output` (the action result); instant steps only see `vars` / `meta`.
   * Empty means the whole action output (`invoke`) or `config.value` (`data.set`).
   */
  valueFrom?: string;
  when?: string;
}

export interface RetryPolicy {
  maxAttempts: number;
  backoffMs: number;
  factor?: number;
}

export interface WaitEvent {
  name: string;
  label?: string;
  assignTo?: string;
}

export type WaitSpec =
  | { kind: 'event'; events: WaitEvent[]; timeoutMs?: number }
  | { kind: 'human'; prompt: string; assignee?: string; events: WaitEvent[]; timeoutMs?: number }
  | { kind: 'delay'; durationMs: number };

export type NodeExecution =
  | { kind: 'instant'; steps?: ActionStep[] }
  | { kind: 'invoke'; steps?: ActionStep[]; invoke: ActionStep; retry?: RetryPolicy }
  | { kind: 'wait'; steps?: ActionStep[]; wait: WaitSpec }
  | { kind: 'final'; outcome: 'success' | 'failure' };

export interface GateBranch {
  key: string;
  label?: string;
}

export interface GateConfig {
  /** Boolean expressions evaluated against { vars, meta }. */
  operands: string[];
  /** XOR only: branch handles rendered on the node, keyed by `out:branch:<key>`. */
  branches?: GateBranch[];
}

export interface MachineOverrides {
  entry?: string[];
  exit?: string[];
  meta?: Record<string, unknown>;
  tags?: string[];
}

export interface NodeUi {
  color?: string;
  collapsed?: boolean;
  note?: string;
  /** Skip execution while keeping the node (and its config) on the canvas. */
  skip?: boolean;
}

export type FlowNodeData = {
  label: string;
  description?: string;
  execution?: NodeExecution;
  gate?: GateConfig;
  outputs?: PortSpec[];
  machine?: MachineOverrides;
  ui?: NodeUi;
} & Record<string, unknown>;

export type FlowNode = Node<FlowNodeData, FlowNodeType>;
