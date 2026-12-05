function randomUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createNodeId(): string {
  return `n_${randomUuid()}`;
}

export function createEdgeId(): string {
  return `e_${randomUuid()}`;
}

export function createFlowId(): string {
  return `flow_${randomUuid()}`;
}
