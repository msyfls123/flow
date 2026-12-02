import { createContext, useContext, type ReactNode } from 'react';

export type RunNodeVisual = 'active' | 'error' | undefined;

interface RunHighlightState {
  activeIds: Set<string>;
  errorNodeId?: string;
}

const EMPTY_IDS = new Set<string>();
const RunHighlightContext = createContext<RunHighlightState>({
  activeIds: EMPTY_IDS,
});

export function collectActiveNodeIds(value: unknown): Set<string> {
  const ids = new Set<string>();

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
      for (const [key, child] of Object.entries(
        current as Record<string, unknown>,
      )) {
        ids.add(key);
        visit(child);
      }
    }
  };

  visit(value);
  return ids;
}

export function RunHighlightProvider({
  activeIds,
  errorNodeId,
  children,
}: {
  activeIds: Set<string>;
  errorNodeId?: string;
  children: ReactNode;
}) {
  return (
    <RunHighlightContext.Provider value={{ activeIds, errorNodeId }}>
      {children}
    </RunHighlightContext.Provider>
  );
}

export function useRunNodeVisual(id: string): RunNodeVisual {
  const { activeIds, errorNodeId } = useContext(RunHighlightContext);
  if (errorNodeId === id) return 'error';
  if (activeIds.has(id)) return 'active';
  return undefined;
}
