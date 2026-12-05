import type { FlowRepository } from './repository';
import { demoFlowRepository } from './local';

export * from './local';
export * from './remote';
export * from './repository';

let activeRepository: FlowRepository = demoFlowRepository;

/** Repository selected by the current page: localStorage or `/api/flows`. */
export function getFlowRepository(): FlowRepository {
  return activeRepository;
}

export function setFlowRepository(repository: FlowRepository): void {
  activeRepository = repository;
}

export function resetFlowRepository(): void {
  activeRepository = demoFlowRepository;
}
