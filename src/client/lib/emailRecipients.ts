interface MeResponse {
  email?: { allowedRecipients?: string[] };
}

let pending: Promise<string[]> | null = null;

/**
 * Load the configured email recipient allowlist from the server. Shared by all
 * callers so the inspector only fetches it once per page load.
 */
export function loadAllowedRecipients(): Promise<string[]> {
  if (!pending) {
    pending = fetch('/api/me')
      .then(async (response) => {
        if (!response.ok) return [];
        const body = (await response.json()) as MeResponse;
        const list = body.email?.allowedRecipients;
        return Array.isArray(list) ? list : [];
      })
      .catch(() => {
        // Let a later mount retry after a transient failure.
        pending = null;
        return [];
      });
  }
  return pending;
}
