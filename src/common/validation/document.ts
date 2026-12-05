import {
  getHandles,
  isAssignable,
  type FlowDocument,
  type FlowEdge,
  type FlowNode,
  type FlowNodeType,
} from '@/common/model';
import {
  defaultActionRegistry,
  validateActionStep,
  type ActionRegistry,
} from '@/common/actions';
import { normalizeExpression, validateExpression } from '@/common/expression';
import {
  analyzeForkJoins,
  type ForkJoinAnalysis,
} from '@/common/graph';
import type { Diagnostic } from './types';

interface ValidateFlowOptions {
  mode?: 'demo' | 'cloud';
  registry?: ActionRegistry;
}

const ID_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const RESERVED_PREFIX = '__';

function childrenOf(doc: FlowDocument, parentId?: string): FlowNode[] {
  return doc.nodes.filter((node) => (node.parentId ?? undefined) === parentId);
}

function edgesOf(doc: FlowDocument, nodeId: string): FlowEdge[] {
  return doc.edges.filter(
    (edge) => edge.source === nodeId && !edge.data?.disabled,
  );
}

function isLogic(type: FlowNodeType): boolean {
  return type.startsWith('logic-');
}

function checkParentChain(doc: FlowDocument): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const byId = new Map(doc.nodes.map((node) => [node.id, node]));

  for (const node of doc.nodes) {
    if (!node.parentId) continue;
    const seen = new Set<string>([node.id]);
    let currentId: string | undefined = node.parentId;
    let valid = true;

    while (currentId) {
      if (seen.has(currentId)) {
        diagnostics.push({
          code: 'E_PARENT_CYCLE',
          severity: 'error',
          message: `节点 "${node.id}" 的父子链存在环`,
          nodeId: node.id,
        });
        valid = false;
        break;
      }
      seen.add(currentId);
      const parent = byId.get(currentId);
      if (!parent) {
        diagnostics.push({
          code: 'E_PARENT_INVALID',
          severity: 'error',
          message: `节点 "${node.id}" 的父节点 "${currentId}" 不存在`,
          nodeId: node.id,
        });
        valid = false;
        break;
      }
      if (parent.type !== 'subflow') {
        diagnostics.push({
          code: 'E_PARENT_INVALID',
          severity: 'error',
          message: `节点 "${node.id}" 的父节点 "${parent.id}" 不是子流程`,
          nodeId: node.id,
        });
        valid = false;
        break;
      }
      currentId = parent.parentId;
    }

    if (valid && node.parentId === node.id) {
      diagnostics.push({
        code: 'E_PARENT_INVALID',
        severity: 'error',
        message: `节点 "${node.id}" 不能以自身作为父节点`,
        nodeId: node.id,
      });
    }
  }

  return diagnostics;
}

function checkLevels(doc: FlowDocument): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const levels: Array<{ parentId?: string; label: string }> = [
    { parentId: undefined, label: '根流程' },
    ...doc.nodes
      .filter((node) => node.type === 'subflow')
      .map((node) => ({ parentId: node.id, label: `子流程 "${node.id}"` })),
  ];

  for (const level of levels) {
    const nodes = childrenOf(doc, level.parentId);
    const starts = nodes.filter((node) => node.type === 'start');
    const ends = nodes.filter((node) => node.type === 'end');

    if (starts.length === 0) {
      diagnostics.push({
        code: level.parentId ? 'E_SUBFLOW_START' : 'E_START_MISSING',
        severity: 'error',
        message: `${level.label}缺少 start 节点`,
        nodeId: level.parentId,
      });
    } else if (starts.length > 1) {
      diagnostics.push({
        code: level.parentId ? 'E_SUBFLOW_START' : 'E_START_MULTIPLE',
        severity: 'error',
        message: `${level.label}只能有一个 start 节点，当前有 ${starts.length} 个`,
        nodeId: starts[1]?.id,
      });
    }

    if (ends.length === 0) {
      diagnostics.push({
        code: level.parentId ? 'E_SUBFLOW_END' : 'W_END_MISSING',
        severity: level.parentId ? 'error' : 'warning',
        message: `${level.label}没有 end 节点`,
        nodeId: level.parentId,
      });
    }
  }

  return diagnostics;
}

function checkLogicNodes(doc: FlowDocument): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];

  for (const node of doc.nodes.filter((item) => isLogic(item.type))) {
    const operands = node.data.gate?.operands ?? [];
    const incoming = doc.edges.filter(
      (edge) => !edge.data?.disabled && edge.target === node.id,
    ).length;
    const isJoin = incoming > 1;

    if (node.type === 'logic-and' || node.type === 'logic-or') {
      // Join nodes may have no operands; operands are optional post-join
      // conditions. Standalone condition combinators still need 2+.
      if (!isJoin && operands.length < 2) {
        diagnostics.push({
          code: 'E_GATE_OPERANDS',
          severity: 'error',
          message: `${node.id} 至少需要 2 个条件`,
          nodeId: node.id,
        });
      }
    }

    if (node.type === 'logic-not' && operands.length !== 1) {
      diagnostics.push({
        code: 'E_GATE_OPERANDS',
        severity: 'error',
        message: `${node.id} 需要且仅需要 1 个条件`,
        nodeId: node.id,
      });
    }

    if (node.type === 'logic-xor') {
      const outEdges = edgesOf(doc, node.id);
      const branches = outEdges.filter(
        (edge) => edge.sourceHandle !== 'out:else',
      );
      const elseEdge = outEdges.find(
        (edge) => edge.sourceHandle === 'out:else',
      );

      if (branches.length < 2) {
        diagnostics.push({
          code: 'E_XOR_BRANCH_MISSING',
          severity: 'error',
          message: `${node.id} 至少需要 2 个条件分支`,
          nodeId: node.id,
        });
      }
      if (!elseEdge) {
        diagnostics.push({
          code: 'E_XOR_ELSE_MISSING',
          severity: 'error',
          message: `${node.id} 缺少 out:else 兜底分支`,
          nodeId: node.id,
        });
      }

      const seen = new Map<string, string>();
      for (const edge of branches) {
        const condition = (edge.data?.condition ?? '').trim();
        if (!condition) {
          diagnostics.push({
            code: 'E_XOR_CONDITION_MISSING',
            severity: 'error',
            message: `XOR 分支 "${edge.id}" 缺少条件`,
            nodeId: node.id,
            edgeId: edge.id,
          });
          continue;
        }
        if (seen.has(condition)) {
          diagnostics.push({
            code: 'E_XOR_CONDITION_DUPLICATE',
            severity: 'error',
            message: `XOR 分支条件重复：${condition}`,
            nodeId: node.id,
            edgeId: edge.id,
          });
        }
        seen.set(condition, edge.id);
      }
    }

    for (const operand of operands) {
      const result = validateExpression(operand);
      if (!result.ok) {
        diagnostics.push({
          code: 'E_EXPRESSION_INVALID',
          severity: 'error',
          message: `条件表达式无效：${result.message}`,
          nodeId: node.id,
        });
      }
    }
  }

  return diagnostics;
}

function checkEdges(
  doc: FlowDocument,
  forkJoin: ForkJoinAnalysis,
): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const byId = new Map(doc.nodes.map((node) => [node.id, node]));
  const outgoingByHandle = new Map<string, FlowEdge[]>();

  for (const edge of doc.edges) {
    if (edge.data?.disabled) continue;

    const source = byId.get(edge.source);
    const target = byId.get(edge.target);

    if (!source || !target) {
      diagnostics.push({
        code: 'E_EDGE_ENDPOINT',
        severity: 'error',
        message: `连线 "${edge.id}" 的起点或终点不存在`,
        edgeId: edge.id,
      });
      continue;
    }

    if (edge.source === edge.target) {
      diagnostics.push({
        code: 'E_SELF_LOOP',
        severity: 'error',
        message: `节点 "${edge.source}" 不能连接到自身`,
        edgeId: edge.id,
        nodeId: edge.source,
      });
    }

    if ((source.parentId ?? undefined) !== (target.parentId ?? undefined)) {
      diagnostics.push({
        code: 'E_CROSS_BOUNDARY',
        severity: 'error',
        message: `连线 "${edge.id}" 跨越了子流程边界`,
        edgeId: edge.id,
      });
    }

    if (target.type === 'start') {
      diagnostics.push({
        code: 'E_START_INCOMING',
        severity: 'error',
        message: `start 节点 "${target.id}" 不能有入边`,
        edgeId: edge.id,
        nodeId: target.id,
      });
    }

    if (source.type === 'end') {
      diagnostics.push({
        code: 'E_END_OUTGOING',
        severity: 'error',
        message: `end 节点 "${source.id}" 不能有出边`,
        edgeId: edge.id,
        nodeId: source.id,
      });
    }

    const sourceHandleId = edge.sourceHandle ?? 'out';
    const targetHandleId = edge.targetHandle ?? 'in';
    const sourceHandle =
      getHandles(source).find(
        (handle) => handle.id === sourceHandleId && handle.kind === 'source',
      ) ??
      (source.type === 'logic-xor' && sourceHandleId.startsWith('out:branch:')
        ? { id: sourceHandleId, kind: 'source' as const, type: 'any' as const }
        : undefined);
    const targetHandle = getHandles(target).find(
      (handle) => handle.id === targetHandleId && handle.kind === 'target',
    );

    if (!sourceHandle || !targetHandle) {
      diagnostics.push({
        code: 'E_HANDLE_UNKNOWN',
        severity: 'error',
        message: `连线 "${edge.id}" 引用了不存在的端口 ${sourceHandleId} → ${targetHandleId}`,
        edgeId: edge.id,
      });
    } else if (!isAssignable(sourceHandle.type, targetHandle.type)) {
      diagnostics.push({
        code: 'E_PORT_TYPE',
        severity: 'error',
        message: `端口类型不兼容：${sourceHandle.type} → ${targetHandle.type}`,
        edgeId: edge.id,
      });
    }

    const key = `${edge.source}::${sourceHandleId}`;
    const list = outgoingByHandle.get(key) ?? [];
    list.push(edge);
    outgoingByHandle.set(key, list);

    const condition = (edge.data?.condition ?? '').trim();
    if (condition) {
      const result = validateExpression(condition);
      if (!result.ok) {
        diagnostics.push({
          code: 'E_EXPRESSION_INVALID',
          severity: 'error',
          message: `连线条件无效：${result.message}`,
          edgeId: edge.id,
        });
      }
    }
  }

  for (const [key, edges] of outgoingByHandle) {
    const [sourceId, sourceHandleId] = key.split('::');
    const source = sourceId ? byId.get(sourceId) : undefined;
    if (!source) continue;

    const handle = getHandles(source).find(
      (item) => item.id === sourceHandleId,
    );
    if (handle?.maxEdges != null && edges.length > handle.maxEdges) {
      diagnostics.push({
        code: 'E_FANOUT',
        severity: 'error',
        message: `${sourceId} 的 ${sourceHandleId} 端口最多 ${handle.maxEdges} 条出边`,
        nodeId: sourceId,
      });
    }

    if (edges.length > 1) {
      const unconditional = edges.filter(
        (edge) => !(edge.data?.condition ?? '').trim(),
      );
      // Multiple unconditional edges are valid when they form a fork/join
      // region (handled by analyzeForkJoins).
      if (unconditional.length > 1 && !forkJoin.byFork.has(sourceId)) {
        diagnostics.push({
          code: 'E_FANOUT_AMBIGUOUS',
          severity: 'error',
          message: `${sourceId} 的 ${sourceHandleId} 端口存在多条无条件出边`,
          nodeId: sourceId,
        });
      }
    }
  }

  // XOR and NOT remain single-entry; AND/OR may act as joins.
  for (const node of doc.nodes.filter(
    (item) => item.type === 'logic-not' || item.type === 'logic-xor',
  )) {
    const incoming = doc.edges.filter((edge) => edge.target === node.id);
    if (incoming.length > 1) {
      diagnostics.push({
        code: 'E_FANIN_LOGIC',
        severity: 'error',
        message: `逻辑节点 "${node.id}" 只能有 1 条入边`,
        nodeId: node.id,
      });
    }
  }

  return diagnostics;
}

function blockersOf(edge: FlowEdge, byId: Map<string, FlowNode>): boolean {
  const source = byId.get(edge.source);
  if (!source) return false;
  if (source.data.ui?.skip) return false;
  const execution = source.data.execution;
  if (!execution) return false;
  return execution.kind === 'invoke' || execution.kind === 'wait';
}

function findCycle(
  doc: FlowDocument,
  parentId: string | undefined,
): string[] | null {
  const nodes = childrenOf(doc, parentId);
  const ids = new Set(nodes.map((node) => node.id));
  const adjacency = new Map<string, string[]>();
  for (const node of nodes) adjacency.set(node.id, []);
  for (const edge of doc.edges) {
    if (edge.data?.disabled) continue;
    if (ids.has(edge.source) && ids.has(edge.target)) {
      adjacency.get(edge.source)?.push(edge.target);
    }
  }

  const state = new Map<string, 'visiting' | 'done'>();
  const stack: string[] = [];

  const visit = (id: string): string[] | null => {
    const status = state.get(id);
    if (status === 'done') return null;
    if (status === 'visiting') {
      const index = stack.indexOf(id);
      return stack.slice(index);
    }

    state.set(id, 'visiting');
    stack.push(id);
    for (const next of adjacency.get(id) ?? []) {
      const cycle = visit(next);
      if (cycle) return cycle;
    }
    stack.pop();
    state.set(id, 'done');
    return null;
  };

  for (const node of nodes) {
    const cycle = visit(node.id);
    if (cycle) return cycle;
  }
  return null;
}

function checkCycles(doc: FlowDocument): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const levels = [
    undefined,
    ...doc.nodes
      .filter((node) => node.type === 'subflow')
      .map((node) => node.id),
  ];

  for (const parentId of levels) {
    const cycle = findCycle(doc, parentId);
    if (!cycle) continue;

    if (!doc.settings.allowCycles) {
      diagnostics.push({
        code: 'E_CYCLE',
        severity: 'error',
        message: `流程存在环：${cycle.join(' → ')}`,
        nodeId: cycle[0],
      });
      continue;
    }

    const byId = new Map(doc.nodes.map((node) => [node.id, node]));
    const nodesInCycle = cycle
      .map((id) => byId.get(id))
      .filter((node): node is FlowNode => Boolean(node));
    const hasBlocker = doc.edges.some(
      (edge) =>
        !edge.data?.disabled &&
        cycle.includes(edge.source) &&
        cycle.includes(edge.target) &&
        blockersOf(edge, byId),
    );
    const allBlocking = nodesInCycle.some((node) => {
      if (node.data.ui?.skip) return false;
      const execution = node.data.execution;
      return execution?.kind === 'invoke' || execution?.kind === 'wait';
    });

    if (!hasBlocker && !allBlocking) {
      diagnostics.push({
        code: 'E_CYCLE_NO_BLOCKER',
        severity: 'error',
        message: `环 ${cycle.join(' → ')} 没有阻塞型节点，可能导致无限执行`,
        nodeId: cycle[0],
      });
    }
  }

  return diagnostics;
}

function checkActions(
  doc: FlowDocument,
  options: ValidateFlowOptions,
): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const mode = options.mode ?? 'demo';
  const registry = options.registry ?? defaultActionRegistry;

  for (const node of doc.nodes) {
    const execution = node.data.execution;
    if (!execution) continue;
    if (node.data.ui?.skip && (node.type === 'task' || node.type === 'subflow')) {
      continue;
    }

    const steps =
      execution.kind === 'instant' || execution.kind === 'invoke'
        ? execution.steps ?? []
        : [];

    for (const step of steps) {
      const result = validateActionStep(step, {
        registry,
        mode,
        requireSync: true,
      });
      if (!result.ok) {
        diagnostics.push({
          code: 'E_ACTION_CONFIG',
          severity: 'error',
          message: `节点 "${node.id}" 的步骤 "${step.id}"：${result.message}`,
          nodeId: node.id,
        });
      }
      if (step.when) {
        const expression = validateExpression(step.when);
        if (!expression.ok) {
          diagnostics.push({
            code: 'E_EXPRESSION_INVALID',
            severity: 'error',
            message: `节点 "${node.id}" 的步骤 "${step.id}" 条件无效：${expression.message}`,
            nodeId: node.id,
          });
        }
      }
      if (step.valueFrom?.trim()) {
        const expression = validateExpression(
          normalizeExpression(step.valueFrom),
        );
        if (!expression.ok) {
          diagnostics.push({
            code: 'E_EXPRESSION_INVALID',
            severity: 'error',
            message: `节点 "${node.id}" 的步骤 "${step.id}" 取值表达式无效：${expression.message}`,
            nodeId: node.id,
          });
        }
      }
    }

    if (execution.kind === 'invoke') {
      const result = validateActionStep(execution.invoke, {
        registry,
        mode,
        requireAsync: true,
      });
      if (!result.ok) {
        diagnostics.push({
          code: 'E_ACTION_CONFIG',
          severity: 'error',
          message: `节点 "${node.id}" 的 invoke 动作：${result.message}`,
          nodeId: node.id,
        });
      }
      if (execution.invoke.when) {
        const expression = validateExpression(execution.invoke.when);
        if (!expression.ok) {
          diagnostics.push({
            code: 'E_EXPRESSION_INVALID',
            severity: 'error',
            message: `节点 "${node.id}" 的 invoke 条件无效：${expression.message}`,
            nodeId: node.id,
          });
        }
      }
      if (execution.invoke.valueFrom?.trim()) {
        const expression = validateExpression(
          normalizeExpression(execution.invoke.valueFrom),
        );
        if (!expression.ok) {
          diagnostics.push({
            code: 'E_EXPRESSION_INVALID',
            severity: 'error',
            message: `节点 "${node.id}" 的 invoke 取值表达式无效：${expression.message}`,
            nodeId: node.id,
          });
        }
      }
    }
  }

  return diagnostics;
}

function checkWarnings(doc: FlowDocument): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];

  for (const node of doc.nodes) {
    if (!node.data.label?.trim()) {
      diagnostics.push({
        code: 'W_EMPTY_LABEL',
        severity: 'warning',
        message: `节点 "${node.id}" 缺少标签`,
        nodeId: node.id,
      });
    }

    if (node.type === 'end') continue;
    const outgoing = edgesOf(doc, node.id);
    if (outgoing.length === 0) {
      diagnostics.push({
        code: 'W_UNCONNECTED_OUTPUT',
        severity: 'warning',
        message: `节点 "${node.id}" 没有出边，将视为终点`,
        nodeId: node.id,
      });
    }
  }

  return diagnostics;
}

/**
 * Full document validation. Runs before compiling and before persisting to the
 * cloud tier; connection-time checks live in `validateConnection`.
 */
export function validateFlow(
  doc: FlowDocument,
  options: ValidateFlowOptions = {},
): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const forkJoin = analyzeForkJoins(doc);

  const seen = new Set<string>();
  for (const node of doc.nodes) {
    if (seen.has(node.id)) {
      diagnostics.push({
        code: 'E_NODE_ID_DUPLICATE',
        severity: 'error',
        message: `节点 ID 重复：${node.id}`,
        nodeId: node.id,
      });
    }
    seen.add(node.id);

    if (node.id.startsWith(RESERVED_PREFIX)) {
      diagnostics.push({
        code: 'E_NODE_ID_RESERVED',
        severity: 'error',
        message: `节点 ID 不能以 "${RESERVED_PREFIX}" 开头：${node.id}`,
        nodeId: node.id,
      });
    } else if (!ID_PATTERN.test(node.id)) {
      diagnostics.push({
        code: 'E_NODE_ID_INVALID',
        severity: 'error',
        message: `节点 ID 不合法：${node.id}`,
        nodeId: node.id,
      });
    }
  }

  diagnostics.push(
    ...checkParentChain(doc),
    ...checkLevels(doc),
    ...checkEdges(doc, forkJoin),
    ...checkLogicNodes(doc),
    ...checkActions(doc, options),
    ...checkCycles(doc),
    ...checkWarnings(doc),
    ...forkJoin.diagnostics,
  );

  return diagnostics;
}
