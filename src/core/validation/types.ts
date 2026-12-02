export type DiagnosticSeverity = 'error' | 'warning' | 'info';

export interface Diagnostic {
  code: string;
  severity: DiagnosticSeverity;
  message: string;
  nodeId?: string;
  edgeId?: string;
  /** Optional suggested fix shown in the UI. */
  fix?: string;
}

export function hasErrors(diagnostics: Diagnostic[]): boolean {
  return diagnostics.some((item) => item.severity === 'error');
}

export function formatDiagnostic(item: Diagnostic): string {
  return `[${item.code}] ${item.message}`;
}
