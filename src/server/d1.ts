import type {
  FlowDocument,
  FlowSummary,
  ListQuery,
  Page,
} from '@/common/model';

/**
 * A rebuildable projection of a flow, stored in D1 so the list page does not
 * need to touch every Durable Object. The shared `editor` database also holds
 * the article editor's `articles` / `resources` tables, so every object owned
 * by this project uses the `flow_` prefix.
 */
export interface FlowIndexRecord {
  id: string;
  ownerId: string;
  ownerEmail?: string;
  title: string;
  description?: string;
  tags: string[];
  visibility: string;
  version: number;
  nodeCount: number;
  edgeCount: number;
  createdAt: number;
  updatedAt: number;
}

interface FlowIndexRow {
  id: string;
  owner_id: string;
  owner_email: string | null;
  title: string;
  description: string | null;
  tags: string;
  visibility: string;
  version: number;
  node_count: number;
  edge_count: number;
  created_at: number;
  updated_at: number;
}

export interface FlowOwner {
  id: string;
  email: string;
}

const SELECT_COLUMNS = `
  id, owner_id, owner_email, title, description, tags, visibility,
  version, node_count, edge_count, created_at, updated_at
`;

function parseTags(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((tag): tag is string => typeof tag === 'string')
      : [];
  } catch {
    return [];
  }
}

export function buildFlowIndexRecord(
  doc: FlowDocument,
  owner: FlowOwner,
): FlowIndexRecord {
  return {
    id: doc.id,
    ownerId: owner.id,
    ownerEmail: owner.email,
    title: doc.meta.title || '未命名流程',
    description: doc.meta.description,
    tags: doc.meta.tags,
    visibility: 'private',
    version: doc.version,
    nodeCount: doc.nodes.length,
    edgeCount: doc.edges.length,
    createdAt: doc.meta.createdAt,
    updatedAt: doc.meta.updatedAt,
  };
}

export function rowToFlowSummary(row: FlowIndexRow): FlowSummary {
  return {
    id: row.id,
    title: row.title,
    description: row.description ?? undefined,
    tags: parseTags(row.tags),
    ownerId: row.owner_id,
    version: row.version,
    nodeCount: row.node_count,
    edgeCount: row.edge_count,
    updatedAt: row.updated_at,
  };
}

export async function upsertFlowIndex(
  db: D1Database,
  record: FlowIndexRecord,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO flow_index (
         id, owner_id, owner_email, title, description, tags, visibility,
         version, node_count, edge_count, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         owner_id = excluded.owner_id,
         owner_email = excluded.owner_email,
         title = excluded.title,
         description = excluded.description,
         tags = excluded.tags,
         visibility = excluded.visibility,
         version = excluded.version,
         node_count = excluded.node_count,
         edge_count = excluded.edge_count,
         updated_at = excluded.updated_at,
         deleted_at = NULL`,
    )
    .bind(
      record.id,
      record.ownerId,
      record.ownerEmail ?? null,
      record.title,
      record.description ?? null,
      JSON.stringify(record.tags),
      record.visibility,
      record.version,
      record.nodeCount,
      record.edgeCount,
      record.createdAt,
      record.updatedAt,
    )
    .run();
}

export async function softDeleteFlowIndex(
  db: D1Database,
  id: string,
  ownerId: string,
): Promise<void> {
  const now = Date.now();
  await db
    .prepare(
      'UPDATE flow_index SET deleted_at = ?, updated_at = ? WHERE id = ? AND owner_id = ?',
    )
    .bind(now, now, id, ownerId)
    .run();
}

export async function getFlowOwner(
  db: D1Database,
  id: string,
): Promise<FlowOwner | null> {
  const row = await db
    .prepare(
      'SELECT owner_id, owner_email FROM flow_index WHERE id = ? AND deleted_at IS NULL',
    )
    .bind(id)
    .first<{ owner_id: string; owner_email: string | null }>();
  if (!row) return null;
  return { id: row.owner_id, email: row.owner_email ?? '' };
}

export interface FlowCursor {
  updatedAt: number;
  id: string;
}

export function encodeCursor(cursor: FlowCursor): string {
  return btoa(`${cursor.updatedAt}:${cursor.id}`).replace(/=+$/, '');
}

export function decodeCursor(raw: string | undefined): FlowCursor | null {
  if (!raw) return null;
  try {
    const decoded = atob(raw);
    const separator = decoded.indexOf(':');
    if (separator <= 0) return null;
    const updatedAt = Number(decoded.slice(0, separator));
    const id = decoded.slice(separator + 1);
    if (!Number.isFinite(updatedAt) || !id) return null;
    return { updatedAt, id };
  } catch {
    return null;
  }
}

export async function listFlowIndexes(
  db: D1Database,
  ownerId: string,
  query: ListQuery = {},
): Promise<Page<FlowSummary>> {
  const limit = Math.min(Math.max(query.limit ?? 30, 1), 100);
  const conditions = ['owner_id = ?', 'deleted_at IS NULL'];
  const bindings: Array<string | number> = [ownerId];

  const needle = query.query?.trim().toLowerCase();
  if (needle) {
    const like = `%${needle}%`;
    conditions.push(
      "(lower(title) LIKE ? OR lower(IFNULL(description, '')) LIKE ? OR lower(tags) LIKE ?)",
    );
    bindings.push(like, like, like);
  }

  if (query.tag) {
    conditions.push('tags LIKE ?');
    bindings.push(`%${JSON.stringify(query.tag)}%`);
  }

  const cursor = decodeCursor(query.cursor);
  if (cursor) {
    conditions.push('(updated_at < ? OR (updated_at = ? AND id < ?))');
    bindings.push(cursor.updatedAt, cursor.updatedAt, cursor.id);
  }

  const statement = db
    .prepare(
      `SELECT ${SELECT_COLUMNS}
       FROM flow_index
       WHERE ${conditions.join(' AND ')}
       ORDER BY updated_at DESC, id DESC
       LIMIT ?`,
    )
    .bind(...bindings, limit + 1);

  const result = await statement.all<FlowIndexRow>();
  const rows = result.results ?? [];
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const last = page.at(-1);

  return {
    items: page.map(rowToFlowSummary),
    nextCursor:
      hasMore && last
        ? encodeCursor({ updatedAt: last.updated_at, id: last.id })
        : undefined,
  };
}
