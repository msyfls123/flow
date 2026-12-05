import { describe, expect, it } from 'vitest';
import type { FlowDocument } from '@/common/model';
import {
  buildFlowIndexRecord,
  decodeCursor,
  encodeCursor,
  rowToFlowSummary,
} from './d1';

function makeDoc(): FlowDocument {
  return {
    schemaVersion: 1,
    id: 'flow_index_test',
    version: 4,
    meta: {
      title: '索引测试',
      description: 'D1 projection',
      tags: ['demo', 'review'],
      createdAt: 100,
      updatedAt: 200,
    },
    variables: [],
    nodes: [
      {
        id: 'start',
        type: 'start',
        position: { x: 0, y: 0 },
        data: { label: '开始' },
      },
    ],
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
  };
}

describe('D1 flow index helpers', () => {
  it('maps a document into a rebuildable index record', () => {
    const record = buildFlowIndexRecord(makeDoc(), {
      id: 'user-1',
      email: 'user@example.com',
    });

    expect(record).toMatchObject({
      id: 'flow_index_test',
      ownerId: 'user-1',
      ownerEmail: 'user@example.com',
      title: '索引测试',
      tags: ['demo', 'review'],
      version: 4,
      nodeCount: 1,
      edgeCount: 0,
      createdAt: 100,
      updatedAt: 200,
    });
  });

  it('maps index rows back to summaries', () => {
    const summary = rowToFlowSummary({
      id: 'flow-1',
      owner_id: 'user-1',
      owner_email: 'user@example.com',
      title: '标题',
      description: null,
      tags: '["a","b"]',
      visibility: 'private',
      version: 2,
      node_count: 3,
      edge_count: 1,
      created_at: 1,
      updated_at: 2,
    });

    expect(summary).toEqual({
      id: 'flow-1',
      title: '标题',
      description: undefined,
      tags: ['a', 'b'],
      ownerId: 'user-1',
      version: 2,
      nodeCount: 3,
      edgeCount: 1,
      updatedAt: 2,
    });
  });

  it('round-trips pagination cursors', () => {
    const encoded = encodeCursor({ updatedAt: 1234, id: 'flow_abc' });
    expect(decodeCursor(encoded)).toEqual({
      updatedAt: 1234,
      id: 'flow_abc',
    });
  });

  it('ignores malformed cursors', () => {
    expect(decodeCursor('not-base64!!')).toBeNull();
    expect(decodeCursor('')).toBeNull();
    expect(decodeCursor(undefined)).toBeNull();
  });
});
