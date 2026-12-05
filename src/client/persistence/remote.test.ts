import { describe, expect, it, vi } from 'vitest';
import type { FlowDocument } from '@/common/model';
import {
  FlowUnauthorizedError,
  RemoteFlowRepository,
} from './remote';
import { FlowVersionConflictError } from './repository';

function makeDoc(overrides: Partial<FlowDocument> = {}): FlowDocument {
  return {
    schemaVersion: 1,
    id: 'flow_test',
    version: 3,
    meta: {
      title: '测试流程',
      tags: ['demo'],
      createdAt: 1,
      updatedAt: 2,
    },
    variables: [],
    nodes: [],
    edges: [],
    viewport: { x: 0, y: 0, zoom: 1 },
    settings: {
      direction: 'TB',
      allowCycles: false,
      maxSteps: 100,
      layout: {
        engine: 'd3-hierarchy',
        nodeGap: 40,
        rankGap: 80,
        componentGap: 120,
      },
    },
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function repositoryWith(handler: (url: string, init?: RequestInit) => Response) {
  const fetchImpl = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) =>
      handler(String(input), init),
  );
  return {
    repository: new RemoteFlowRepository({
      baseUrl: 'https://example.test/api/flows',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    }),
    fetchImpl,
  };
}

describe('RemoteFlowRepository', () => {
  it('lists flows with query parameters', async () => {
    const { repository, fetchImpl } = repositoryWith(() =>
      jsonResponse({ items: [{ id: 'a' }], nextCursor: 'next' }),
    );

    const page = await repository.list({ query: '复盘', limit: 10 });

    expect(page.items).toHaveLength(1);
    expect(page.nextCursor).toBe('next');
    const [url, init] = fetchImpl.mock.calls[0];
    const parsed = new URL(String(url));
    expect(parsed.pathname).toBe('/api/flows');
    expect(parsed.searchParams.get('query')).toBe('复盘');
    expect(parsed.searchParams.get('limit')).toBe('10');
    expect(init?.credentials).toBe('include');
  });

  it('returns null when the document does not exist', async () => {
    const { repository } = repositoryWith(() =>
      jsonResponse({ error: { code: 'FLOW_NOT_FOUND' } }, 404),
    );

    await expect(repository.get('missing')).resolves.toBeNull();
  });

  it('throws FlowVersionConflictError on 409', async () => {
    const { repository } = repositoryWith(() =>
      jsonResponse(
        {
          error: {
            code: 'FLOW_VERSION_CONFLICT',
            message: 'conflict',
            details: { currentVersion: 7 },
          },
        },
        409,
      ),
    );

    const error = await repository
      .save(makeDoc(), 6)
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(FlowVersionConflictError);
    expect((error as FlowVersionConflictError).currentVersion).toBe(7);
  });

  it('throws FlowUnauthorizedError on 401', async () => {
    const { repository } = repositoryWith(() =>
      jsonResponse({ error: { message: 'unauthorized' } }, 401),
    );

    await expect(repository.list()).rejects.toBeInstanceOf(
      FlowUnauthorizedError,
    );
  });

  it('creates documents with a POST body', async () => {
    const doc = makeDoc();
    const { repository, fetchImpl } = repositoryWith(() =>
      jsonResponse(doc, 201),
    );

    const created = await repository.create(doc);

    expect(created.id).toBe(doc.id);
    const [, init] = fetchImpl.mock.calls[0];
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({ doc });
  });
});
