import { createContext, useContext, type ReactNode } from 'react';

export type RunNodeVisual = 'active' | 'visited' | 'error' | undefined;

interface RunHighlightState {
  activeIds: Set<string>;
  visitedIds: Set<string>;
  errorNodeId?: string;
}

const EMPTY_IDS = new Set<string>();
const RunHighlightContext = createContext<RunHighlightState>({
  activeIds: EMPTY_IDS,
  visitedIds: EMPTY_IDS,
});

export function collectActiveNodeIds(value: unknown): Set<string> {
  const ids = new Set<string>();

  // Only leaf states are "current". A compound/parallel parent such as a
  // subflow is entered too, but it should use the visited border without the
  // blinking current-node dot.
  const visit = (current: unknown) => {
    if (typeof current === 'string') {
      ids.add(current);
      return;
    }
    if (Array.isArray(current)) {
      for (const item of current) visit(item);
      return;
    }
    if (current && typeof current === 'object') {
      for (const child of Object.values(current as Record<string, unknown>)) {
        visit(child);
      }
    }
  };

  visit(value);
  return ids;
}

export function RunHighlightProvider({
  activeIds,
  visitedIds,
  errorNodeId,
  children,
}: {
  activeIds: Set<string>;
  visitedIds: Set<string>;
  errorNodeId?: string;
  children: ReactNode;
}) {
  return (
    <RunHighlightContext.Provider
      value={{ activeIds, visitedIds, errorNodeId }}
    >
      {children}
    </RunHighlightContext.Provider>
  );
}

export function useRunNodeVisual(id: string): RunNodeVisual {
  const { activeIds, visitedIds, errorNodeId } = useContext(
    RunHighlightContext,
  );
  if (errorNodeId === id) return 'error';
  if (activeIds.has(id)) return 'active';
  if (visitedIds.has(id)) return 'visited';
  return undefined;
}
