import type { Connection } from '@xyflow/react';
import {
  getHandles,
  isAssignable,
  type FlowDocument,
  type FlowEdge,
  type FlowNode,
  type FlowNodeType,
  type HandleSpec,
} from '@/common/model';

export interface ConnectionValidation {
  ok: boolean;
  code: string;
  message: string;
}

export const CONNECTABLE_NODE_TYPES: FlowNodeType[] = [
  'task',
  'subflow',
  'end',
  'logic-and',
  'logic-or',
  'logic-xor',
  'logic-not',
];

function pass(): ConnectionValidation {
  return { ok: true, code: 'OK', message: '' };
}

function fail(code: string, message: string): ConnectionValidation {
  return { ok: false, code, message };
}

function findNode(doc: FlowDocument, id: string): FlowNode | undefined {
  return doc.nodes.find((node) => node.id === id);
}

function findHandle(
  node: FlowNode,
  id: string,
  kind: HandleSpec['kind'],
): HandleSpec | undefined {
  const handle = getHandles(node).find(
    (item) => item.id === id && item.kind === kind,
  );
  if (handle) return handle;

  // XOR branch handles are derived from edges instead of being persisted on
  // the node, so any `out:branch:<key>` handle is a valid source.
  if (
    kind === 'source' &&
    node.type === 'logic-xor' &&
    id.startsWith('out:branch:')
  ) {
    return { id, kind: 'source', type: 'any', label: id.slice(11) };
  }
  return undefined;
}


function handleLabel(handle: HandleSpec): string {
  return handle.label ?? handle.id;
}

function wouldExceedFanOut(
  doc: FlowDocument,
  sourceId: string,
  sourceHandle: string,
  handle: HandleSpec,
): boolean {
  if (handle.maxEdges == null) return false;
  const count = doc.edges.filter(
    (edge) =>
      edge.source === sourceId && edge.sourceHandle === sourceHandle,
  ).length;
  return count >= handle.maxEdges;
}

function wouldExceedFanIn(
  doc: FlowDocument,
  targetId: string,
  targetHandle: string,
  handle: HandleSpec,
): boolean {
  if (handle.maxEdges == null) return false;
  const count = doc.edges.filter(
    (edge) =>
      edge.target === targetId && edge.targetHandle === targetHandle,
  ).length;
  return count >= handle.maxEdges;
}

export function validateConnection(
  doc: FlowDocument,
  connection: Connection | FlowEdge,
): ConnectionValidation {
  const sourceId = connection.source;
  const targetId = connection.target;

  if (!sourceId || !targetId) {
    return fail('E_MISSING_ENDPOINT', '连线缺少起点或终点');
  }
  if (sourceId === targetId) {
    return fail('E_SELF_LOOP', '不能把节点连接到自身');
  }

  const source = findNode(doc, sourceId);
  const target = findNode(doc, targetId);
  if (!source) return fail('E_SOURCE_MISSING', '起点节点不存在');
  if (!target) return fail('E_TARGET_MISSING', '终点节点不存在');

  if (source.type === 'end') {
    return fail('E_END_SOURCE', '结束节点没有输出端口，不能继续连接');
  }
  if (target.type === 'start') {
    return fail('E_START_TARGET', '开始节点不能作为连线终点');
  }

  const sourceHandleId = connection.sourceHandle ?? null;
  const targetHandleId = connection.targetHandle ?? null;
  if (!sourceHandleId || !targetHandleId) {
    return fail('E_HANDLE_MISSING', '请从节点的输出端口拖到目标端口');
  }

  const sourceHandle = findHandle(source, sourceHandleId, 'source');
  const targetHandle = findHandle(target, targetHandleId, 'target');
  if (!sourceHandle) {
    return fail('E_SOURCE_HANDLE', `起点端口 "${sourceHandleId}" 不存在`);
  }
  if (!targetHandle) {
    return fail('E_TARGET_HANDLE', `目标端口 "${targetHandleId}" 不存在`);
  }

  if ((source.parentId ?? null) !== (target.parentId ?? null)) {
    return fail('E_CROSS_BOUNDARY', '不能跨子流程边界直接连接');
  }

  if (!isAssignable(sourceHandle.type, targetHandle.type)) {
    return fail(
      'E_PORT_TYPE',
      `端口类型不兼容：${sourceHandle.type} → ${targetHandle.type}`,
    );
  }

  const duplicate = doc.edges.some(
    (edge) =>
      edge.source === sourceId &&
      edge.target === targetId &&
      edge.sourceHandle === sourceHandleId &&
      edge.targetHandle === targetHandleId,
  );
  if (duplicate) {
    return fail('E_DUPLICATE', '这条连线已经存在');
  }

  if (wouldExceedFanOut(doc, sourceId, sourceHandleId, sourceHandle)) {
    return fail(
      'E_FANOUT',
      `${handleLabel(sourceHandle)} 端口只能连接 ${sourceHandle.maxEdges} 条出边`,
    );
  }

  if (wouldExceedFanIn(doc, targetId, targetHandleId, targetHandle)) {
    return fail(
      'E_FANIN',
      `${handleLabel(targetHandle)} 端口只能接收 ${targetHandle.maxEdges} 条入边`,
    );
  }

  return pass();
}

/**
 * Checks whether a source handle can start a new edge. Used before opening the
 * "create a node here" picker so the user doesn't create a node that can't be
 * connected.
 */
export function validateConnectionSource(
  doc: FlowDocument,
  sourceId: string,
  sourceHandleId: string,
): ConnectionValidation {
  const source = findNode(doc, sourceId);
  if (!source) return fail('E_SOURCE_MISSING', '起点节点不存在');
  if (source.type === 'end') {
    return fail('E_END_SOURCE', '结束节点不能继续连接');
  }

  const sourceHandle = findHandle(source, sourceHandleId, 'source');
  if (!sourceHandle) {
    return fail('E_SOURCE_HANDLE', `起点端口 "${sourceHandleId}" 不存在`);
  }

  if (wouldExceedFanOut(doc, sourceId, sourceHandleId, sourceHandle)) {
    return fail(
      'E_FANOUT',
      `${handleLabel(sourceHandle)} 端口已达到最大连接数`,
    );
  }

  return pass();
}

export function getPrimarySourceHandle(
  node: FlowNode,
): string | undefined {
  switch (node.type) {
    case 'start':
    case 'task':
    case 'subflow':
      return 'out';
    case 'logic-and':
    case 'logic-or':
    case 'logic-not':
      return 'out:true';
    case 'logic-xor':
      return 'out:else';
    default:
      return undefined;
  }
}
