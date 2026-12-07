import type { FlowDocument, FlowEdge, FlowNode } from '@/common/model';
import type { Diagnostic } from '@/common/validation/types';

export type ForkJoinKind = 'and' | 'or';

export interface ForkJoinPlan {
  forkId: string;
  joinId: string;
  kind: ForkJoinKind;
  /**
   * Node ids of each branch in execution order, excluding the fork and join.
   * Branch order is deterministic (`priority`, then edge id).
   */
  branches: string[][];
}

export interface ForkJoinAnalysis {
  plans: ForkJoinPlan[];
  byFork: Map<string, ForkJoinPlan>;
  byJoin: Map<string, ForkJoinPlan>;
  diagnostics: Diagnostic[];
}

function activeEdges(doc: FlowDocument): FlowEdge[] {
  return doc.edges.filter((edge) => !edge.data?.disabled);
}

function outEdges(doc: FlowDocument, nodeId: string): FlowEdge[] {
  return activeEdges(doc)
    .filter((edge) => edge.source === nodeId)
    .sort(
      (a, b) =>
        (a.data?.priority ?? 0) - (b.data?.priority ?? 0) ||
        a.id.localeCompare(b.id),
    );
}

function forkEdges(doc: FlowDocument, nodeId: string): FlowEdge[] {
  return outEdges(doc, nodeId).filter(
    (edge) => (edge.sourceHandle ?? 'out') === 'out',
  );
}

function indegree(doc: FlowDocument, nodeId: string): number {
  return activeEdges(doc).filter((edge) => edge.target === nodeId).length;
}

function isJoinNode(node: FlowNode | undefined): boolean {
  return node?.type === 'logic-and' || node?.type === 'logic-or';
}

function isJoinCandidate(doc: FlowDocument, node: FlowNode | undefined): boolean {
  return Boolean(node && isJoinNode(node) && indegree(doc, node.id) >= 2);
}

function isForkCandidate(doc: FlowDocument, node: FlowNode): boolean {
  if (node.type === 'logic-and' || node.type === 'logic-or') return false;
  if (node.type === 'logic-xor' || node.type === 'logic-not') return false;
  if (node.type === 'end') return false;
  if (node.data.execution?.kind === 'final') return false;
  const edges = forkEdges(doc, node.id);
  return (
    edges.length >= 2 &&
    edges.every((edge) => !(edge.data?.condition ?? '').trim())
  );
}

interface BranchWalk {
  path: string[];
  joinId?: string;
  error?: string;
}

/**
 * Walks a single linear branch until it reaches a join candidate. Fork/join
 * regions with nested forks or shared nodes are reported as unsupported
 * instead of being compiled incorrectly.
 */
function walkBranch(
  doc: FlowDocument,
  byId: Map<string, FlowNode>,
  headId: string,
  forkId: string,
  forkParentId: string | undefined,
  seen: Set<string>,
): BranchWalk {
  const path: string[] = [];
  let currentId = headId;

  for (;;) {
    if (currentId === forkId) {
      return { path, error: '分支回到了 fork 节点' };
    }
    if (seen.has(currentId)) {
      return { path, error: `分支节点重复或成环："${currentId}"` };
    }
    seen.add(currentId);

    const node = byId.get(currentId);
    if (!node) return { path, error: `节点 "${currentId}" 不存在` };
    if ((node.parentId ?? undefined) !== forkParentId) {
      return {
        path,
        error: `分支节点「${node.data.label?.trim() || currentId}」与 fork 不在同一层级`,
      };
    }
    if (node.data.execution?.kind === 'final' || node.type === 'end') {
      return { path, error: `分支在到达 join 之前就结束了` };
    }

    if (isJoinCandidate(doc, node)) {
      if (path.length === 0) {
        return { path, error: 'fork 不能直接连到 join' };
      }
      return { path, joinId: node.id };
    }

    path.push(currentId);

    const edges = forkEdges(doc, currentId);
    if (edges.length !== 1) {
      const label = node.data.label?.trim() || currentId;
      if (edges.length === 0 && node.data.execution?.kind === 'wait') {
        const wait = node.data.execution.wait;
        const kind =
          wait.kind === 'human'
            ? '人工等待'
            : wait.kind === 'delay'
              ? '延时'
              : '事件等待';
        return {
          path,
          error: `分支内部节点「${label}」是${kind}节点，其事件/超时出口不是普通的 out 出边，无法参与 fork/join；请改用子流程封装，或改用单个等待节点（用 timeoutMs 表达超时）`,
        };
      }
      return {
        path,
        error: `分支内部节点「${label}」必须恰好有 1 条 out 出边`,
      };
    }
    const edge = edges[0]!;
    if ((edge.data?.condition ?? '').trim()) {
      return { path, error: `分支边 "${edge.id}" 不能带条件` };
    }

    currentId = edge.target;
  }
}

function buildPlan(
  doc: FlowDocument,
  byId: Map<string, FlowNode>,
  fork: FlowNode,
): { plan?: ForkJoinPlan; error?: string } {
  const edges = forkEdges(doc, fork.id);
  const branches: string[][] = [];
  const allSeen = new Set<string>([fork.id]);
  const forkParentId = fork.parentId ?? undefined;
  let joinId: string | undefined;

  for (const edge of edges) {
    const walk = walkBranch(
      doc,
      byId,
      edge.target,
      fork.id,
      forkParentId,
      new Set(allSeen),
    );
    if (walk.error || !walk.joinId) {
      return { error: walk.error ?? '无法确定 join 节点' };
    }
    if (joinId && joinId !== walk.joinId) {
      return { error: '多个分支汇合到了不同的 join 节点' };
    }
    joinId = walk.joinId;
    for (const id of walk.path) {
      if (allSeen.has(id)) {
        return { error: `分支之间共享节点 "${id}"` };
      }
      allSeen.add(id);
    }
    branches.push(walk.path);
  }

  if (!joinId) return { error: '没有找到 join 节点' };
  const join = byId.get(joinId);
  if (!join || !isJoinCandidate(doc, join)) {
    return { error: `"${joinId}" 不是有效的 AND/OR join` };
  }
  if ((join.parentId ?? undefined) !== forkParentId) {
    return { error: `join 「${join.data.label?.trim() || joinId}」与 fork 不在同一层级` };
  }

  // Each branch must be a linear chain whose only incoming edge is the fork
  // (first node) or the previous node in the same branch.
  for (const branch of branches) {
    for (let index = 0; index < branch.length; index += 1) {
      const id = branch[index]!;
      const expected = index === 0 ? fork.id : branch[index - 1]!;
      const incoming = activeEdges(doc)
        .filter((edge) => edge.target === id)
        .map((edge) => edge.source);
      if (incoming.length !== 1 || incoming[0] !== expected) {
        return { error: `分支节点 "${id}" 存在分支外的入边` };
      }
    }
  }

  const incoming = activeEdges(doc).filter((edge) => edge.target === joinId);
  const tails = new Set(branches.map((branch) => branch[branch.length - 1]));
  if (incoming.length !== tails.size) {
    return { error: `join "${joinId}" 的入边必须全部来自这些分支` };
  }
  for (const edge of incoming) {
    if (!tails.has(edge.source)) {
      return { error: `join "${joinId}" 存在来自分支外部的入边 "${edge.id}"` };
    }
  }

  return {
    plan: {
      forkId: fork.id,
      joinId,
      kind: join.type === 'logic-and' ? 'and' : 'or',
      branches,
    },
  };
}

/**
 * Finds simple fork → linear branches → AND/OR join regions. Plans are
 * compiled to XState parallel states: AND joins wait for every region, OR
 * joins continue as soon as the first region finishes.
 */
export function analyzeForkJoins(doc: FlowDocument): ForkJoinAnalysis {
  const byId = new Map(doc.nodes.map((node) => [node.id, node]));
  const plans: ForkJoinPlan[] = [];
  const diagnostics: Diagnostic[] = [];
  const claimed = new Set<string>();

  for (const node of doc.nodes) {
    if (!isForkCandidate(doc, node)) continue;
    const result = buildPlan(doc, byId, node);
    if (result.plan) {
      const ids = [
        result.plan.forkId,
        result.plan.joinId,
        ...result.plan.branches.flat(),
      ];
      const conflict = ids.find((id) => claimed.has(id));
      if (conflict) {
        diagnostics.push({
          code: 'E_FANOUT_AMBIGUOUS',
          severity: 'error',
          message: `节点 "${node.id}" 的 fork 区域与另一个 fork/join 共享节点 "${conflict}"`,
          nodeId: node.id,
          fix: '每个节点只能属于一个 fork 区域；请拆分连线或改用子流程',
        });
        continue;
      }
      for (const id of ids) claimed.add(id);
      plans.push(result.plan);
      continue;
    }
    diagnostics.push({
      code: 'E_FANOUT_AMBIGUOUS',
      severity: 'error',
      message: `节点 "${node.id}" 的多条无条件出边无法组成 fork/join：${result.error}`,
      nodeId: node.id,
      fix: '让所有分支汇合到同一个 AND/OR 节点，或为分支添加条件',
    });
  }

  const byFork = new Map(plans.map((plan) => [plan.forkId, plan]));
  const byJoin = new Map(plans.map((plan) => [plan.joinId, plan]));

  for (const node of doc.nodes) {
    if (!isJoinNode(node)) continue;
    if (indegree(doc, node.id) < 2) continue;
    if (byJoin.has(node.id)) continue;
    // An OR node without a fork is a plain merge point: any incoming branch
    // continues. AND still requires a fork so every branch is accounted for.
    if (node.type === 'logic-or') continue;
    diagnostics.push({
      code: 'E_JOIN_UNSUPPORTED',
      severity: 'error',
      message: `AND 节点 "${node.id}" 有多个输入，但没有对应的 fork 区域`,
      nodeId: node.id,
      fix: '让这些输入来自同一个节点的多条无条件出边，或改用 OR 合并/任务节点',
    });
  }

  return { plans, byFork, byJoin, diagnostics };
}
