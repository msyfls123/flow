import type {
  FlowDocument,
  FlowSummary,
  FlowVersionSummary,
  ListQuery,
  Page,
} from '@/common/model';
import { FlowVersionConflictError, type FlowRepository } from './repository';

interface RemoteErrorBody {
  error?: {
    code?: string;
    message?: string;
    details?: { currentVersion?: number };
  };
}

export class FlowUnauthorizedError extends Error {
  constructor() {
    super('登录状态已失效，请重新登录');
    this.name = 'FlowUnauthorizedError';
  }
}

export class FlowNotFoundError extends Error {
  constructor(message = '流程不存在或已被删除') {
    super(message);
    this.name = 'FlowNotFoundError';
  }
}

export interface RemoteRepositoryOptions {
  /** API prefix; overridable for tests. */
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

const JSON_HEADERS = { 'content-type': 'application/json' };

/**
 * Talks to the Astro `/api/flows` endpoints. The editor uses this repository
 * in cloud mode; `version` continues to follow the same optimistic-locking
 * contract as `LocalFlowRepository`.
 */
export class RemoteFlowRepository implements FlowRepository {
  readonly mode = 'cloud' as const;

  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: RemoteRepositoryOptions = {}) {
    this.baseUrl = (options.baseUrl ?? '/api/flows').replace(/\/$/, '');
    // `fetch` throws "Illegal invocation" when called with a non-global
    // receiver, so never store the bare function as a class property.
    this.fetchImpl =
      options.fetchImpl ??
      ((input, init) => globalThis.fetch(input, init));
  }

  private async call(
    path: string,
    init?: RequestInit,
    allowNotFound = false,
  ): Promise<Response> {
    const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
      credentials: 'include',
      ...init,
      headers: init?.body
        ? { ...JSON_HEADERS, ...init?.headers }
        : init?.headers,
    });

    if (response.status === 401) throw new FlowUnauthorizedError();
    if (allowNotFound && response.status === 404) return response;

    if (!response.ok) {
      let body: RemoteErrorBody = {};
      try {
        body = (await response.json()) as RemoteErrorBody;
      } catch {
        // Ignore non-JSON error bodies.
      }
      if (
        response.status === 409 &&
        body.error?.code === 'FLOW_VERSION_CONFLICT'
      ) {
        throw new FlowVersionConflictError(
          body.error.details?.currentVersion ?? 0,
        );
      }
      if (response.status === 404) {
        throw new FlowNotFoundError(body.error?.message);
      }
      throw new Error(body.error?.message ?? `请求失败（${response.status}）`);
    }

    return response;
  }

  async list(query: ListQuery = {}): Promise<Page<FlowSummary>> {
    const params = new URLSearchParams();
    if (query.query) params.set('query', query.query);
    if (query.tag) params.set('tag', query.tag);
    if (query.cursor) params.set('cursor', query.cursor);
    if (query.limit) params.set('limit', String(query.limit));
    const suffix = params.size > 0 ? `?${params.toString()}` : '';
    const response = await this.call(suffix);
    return (await response.json()) as Page<FlowSummary>;
  }

  async get(id: string): Promise<FlowDocument | null> {
    const response = await this.call(
      `/${encodeURIComponent(id)}`,
      undefined,
      true,
    );
    if (response.status === 404) return null;
    return (await response.json()) as FlowDocument;
  }

  async create(doc: FlowDocument): Promise<FlowDocument> {
    const response = await this.call('', {
      method: 'POST',
      body: JSON.stringify({ doc }),
    });
    return (await response.json()) as FlowDocument;
  }

  async save(
    doc: FlowDocument,
    expectedVersion: number,
  ): Promise<FlowDocument> {
    const response = await this.call(`/${encodeURIComponent(doc.id)}`, {
      method: 'PUT',
      body: JSON.stringify({ doc, expectedVersion }),
    });
    return (await response.json()) as FlowDocument;
  }

  async delete(id: string): Promise<void> {
    await this.call(`/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  async duplicate(id: string): Promise<FlowDocument> {
    const response = await this.call(
      `/${encodeURIComponent(id)}/duplicate`,
      { method: 'POST' },
    );
    return (await response.json()) as FlowDocument;
  }

  async listVersions(id: string): Promise<FlowVersionSummary[]> {
    const response = await this.call(`/${encodeURIComponent(id)}/versions`);
    const body = (await response.json()) as { items?: FlowVersionSummary[] };
    return body.items ?? [];
  }

  async getVersion(id: string, version: number): Promise<FlowDocument | null> {
    const response = await this.call(
      `/${encodeURIComponent(id)}/versions/${version}`,
      undefined,
      true,
    );
    if (response.status === 404) return null;
    return (await response.json()) as FlowDocument;
  }

  async restoreVersion(id: string, version: number): Promise<FlowDocument> {
    const response = await this.call(
      `/${encodeURIComponent(id)}/versions/${version}/restore`,
      { method: 'POST' },
    );
    return (await response.json()) as FlowDocument;
  }
}
