import { DurableObject } from 'cloudflare:workers';
import {
  sanitizeDocumentForStorage,
  type FlowDocument,
  type FlowVersionSummary,
} from '@/common/model';
import type {
  RunIndexDetail,
  RunIndexItem,
  RunIndexListInput,
  RunIndexPage,
  RunIndexSummary,
} from '@/common/run/history';
import type { ServerRunStatus } from '@/common/run/types';
import {
  buildFlowIndexRecord,
  softDeleteFlowIndex,
  upsertFlowIndex,
  type FlowOwner,
} from './d1';
import { runStub } from './runs';

const VERSION_RETENTION = 20;
const RUN_RETENTION = 200;
const OUTBOX_BATCH = 20;

export interface SaveResult {
  ok: true;
  doc: FlowDocument;
  version: number;
  syncedToD1: boolean;
}

export type SaveOutcome =
  | SaveResult
  | { ok: false; code: 'conflict'; currentVersion: number }
  | { ok: false; code: 'forbidden' }
  | { ok: false; code: 'not_found' };

export type DeleteOutcome =
  | { ok: true }
  | { ok: false; code: 'forbidden' | 'not_found' };

type OutboxPayload =
  | { kind: 'upsert'; record: ReturnType<typeof buildFlowIndexRecord> }
  | { kind: 'delete'; id: string; ownerId: string };

interface FlowRow {
  [key: string]: SqlStorageValue;
  id: string;
  owner_id: string;
  doc: string;
  version: number;
  created_at: number;
  updated_at: number;
}

interface VersionRow {
  [key: string]: SqlStorageValue;
  version: number;
  doc: string;
  created_at: number;
  created_by: string | null;
}

interface OutboxRow {
  [key: string]: SqlStorageValue;
  id: number;
  payload: string;
  attempts: number;
}

interface RunIndexRow {
  [key: string]: SqlStorageValue;
  run_id: string;
  flow_version: number;
  status: string;
  outcome: string | null;
  started_at: number;
  finished_at: number | null;
  end_node_id: string | null;
  end_node_label: string | null;
  error: string | null;
  vars_json: string | null;
  vars_truncated: number;
}

/**
 * One Durable Object per flow. It owns the authoritative document and its
 * version history in local SQLite, and projects rebuildable list metadata into
 * the shared D1 `flow_index` table through `sync_outbox`.
 */
export class FlowDO extends DurableObject<Env> {
  private flushing: Promise<void> | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.migrate();
    });
  }

  private migrate(): void {
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS flow (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        doc TEXT NOT NULL,
        version INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS flow_version (
        flow_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        doc TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        created_by TEXT,
        PRIMARY KEY (flow_id, version)
      );
      CREATE TABLE IF NOT EXISTS sync_outbox (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        flow_id TEXT NOT NULL,
        payload TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        next_attempt_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS run_index (
        run_id TEXT PRIMARY KEY,
        flow_id TEXT NOT NULL,
        flow_version INTEGER NOT NULL,
        owner_id TEXT NOT NULL,
        status TEXT NOT NULL,
        outcome TEXT,
        started_at INTEGER NOT NULL,
        finished_at INTEGER,
        end_node_id TEXT,
        end_node_label TEXT,
        error TEXT,
        vars_json TEXT,
        vars_truncated INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_run_index_started
        ON run_index (started_at DESC, run_id DESC);
    `);
  }

  private readFlow(): FlowRow | null {
    const rows = this.ctx.storage.sql
      .exec<FlowRow>(
        'SELECT id, owner_id, doc, version, created_at, updated_at FROM flow LIMIT 1',
      )
      .toArray();
    return rows[0] ?? null;
  }

  async getDoc(userId: string): Promise<FlowDocument | null> {
    const row = this.readFlow();
    if (!row || row.owner_id !== userId) return null;
    return JSON.parse(row.doc) as FlowDocument;
  }

  /** Idempotent projection from RunDO. Terminal rows are never downgraded. */
  async upsertRun(summary: RunIndexSummary): Promise<void> {
    const existing = this.ctx.storage.sql
      .exec<{ status: string }>(
        'SELECT status FROM run_index WHERE run_id = ?',
        summary.runId,
      )
      .toArray()[0];
    if (existing && isTerminalStatus(existing.status) && !isTerminalStatus(summary.status)) {
      return;
    }

    const now = Date.now();
    const varsJson = summary.vars ? JSON.stringify(summary.vars) : null;
    this.ctx.storage.sql.exec(
      `INSERT INTO run_index (
         run_id, flow_id, flow_version, owner_id, status, outcome,
         started_at, finished_at, end_node_id, end_node_label, error,
         vars_json, vars_truncated, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(run_id) DO UPDATE SET
         status = excluded.status,
         outcome = excluded.outcome,
         finished_at = excluded.finished_at,
         end_node_id = excluded.end_node_id,
         end_node_label = excluded.end_node_label,
         error = excluded.error,
         vars_json = excluded.vars_json,
         vars_truncated = excluded.vars_truncated,
         updated_at = excluded.updated_at`,
      summary.runId,
      summary.flowId,
      summary.flowVersion,
      summary.ownerId,
      summary.status,
      summary.outcome ?? null,
      summary.startedAt,
      summary.finishedAt ?? null,
      summary.endNodeId ?? null,
      summary.endNodeLabel ?? null,
      summary.error ?? null,
      varsJson,
      summary.varsTruncated ? 1 : 0,
      now,
      now,
    );

    this.ctx.storage.sql.exec(
      `DELETE FROM run_index WHERE run_id IN (
         SELECT run_id FROM run_index
         ORDER BY started_at DESC, run_id DESC
         LIMIT -1 OFFSET ?
       )`,
      RUN_RETENTION,
    );
  }

  /**
   * Repairs a non-terminal run_index row by asking RunDO for its terminal
   * summary. Before the projection delivery race was fixed, a terminal update
   * could be dropped while the initial `running` projection was in flight.
   */
  private async reconcileRunRow(
    userId: string,
    row: RunIndexRow,
  ): Promise<RunIndexRow> {
    if (isTerminalStatus(row.status)) return row;
    try {
      const summary = await runStub(this.env, row.run_id).resyncIndex(userId);
      if (!summary || !isTerminalStatus(summary.status)) return row;
      await this.upsertRun(summary);
      return {
        ...row,
        status: summary.status,
        outcome: summary.outcome ?? null,
        finished_at: summary.finishedAt ?? null,
        end_node_id: summary.endNodeId ?? null,
        end_node_label: summary.endNodeLabel ?? null,
        error: summary.error ?? null,
        vars_json: summary.vars ? JSON.stringify(summary.vars) : null,
        vars_truncated: summary.varsTruncated ? 1 : 0,
      };
    } catch (error) {
      console.error('flow: run index reconciliation failed', error);
      return row;
    }
  }

  async listRuns(
    userId: string,
    input: RunIndexListInput = {},
  ): Promise<RunIndexPage | null> {
    const flow = this.readFlow();
    if (!flow || flow.owner_id !== userId) return null;

    const limit = Math.min(100, Math.max(1, input.limit ?? 20));
    const cursor = parseRunCursor(input.cursor);
    const rows = cursor
      ? this.ctx.storage.sql
          .exec<RunIndexRow>(
            `SELECT run_id, flow_version, status, outcome, started_at,
                    finished_at, end_node_id, end_node_label, error,
                    vars_json, vars_truncated
             FROM run_index
             WHERE flow_id = ?
               AND (started_at < ? OR (started_at = ? AND run_id < ?))
             ORDER BY started_at DESC, run_id DESC
             LIMIT ?`,
            flow.id,
            cursor.startedAt,
            cursor.startedAt,
            cursor.runId,
            limit + 1,
          )
          .toArray()
      : this.ctx.storage.sql
          .exec<RunIndexRow>(
            `SELECT run_id, flow_version, status, outcome, started_at,
                    finished_at, end_node_id, end_node_label, error,
                    vars_json, vars_truncated
             FROM run_index
             WHERE flow_id = ?
             ORDER BY started_at DESC, run_id DESC
             LIMIT ?`,
            flow.id,
            limit + 1,
          )
          .toArray();

    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    const last = pageRows[pageRows.length - 1];
    const reconciled = await Promise.all(
      pageRows.map((row) => this.reconcileRunRow(userId, row)),
    );
    return {
      items: reconciled.map(toRunIndexItem),
      nextCursor:
        hasMore && last
          ? `${last.started_at}|${last.run_id}`
          : undefined,
    };
  }

  async getRun(
    userId: string,
    runId: string,
  ): Promise<RunIndexDetail | null> {
    const flow = this.readFlow();
    if (!flow || flow.owner_id !== userId) return null;
    const row = this.ctx.storage.sql
      .exec<RunIndexRow>(
        `SELECT run_id, flow_version, status, outcome, started_at,
                finished_at, end_node_id, end_node_label, error,
                vars_json, vars_truncated
         FROM run_index WHERE flow_id = ? AND run_id = ?`,
        flow.id,
        runId,
      )
      .toArray()[0];
    if (!row) return null;
    const repaired = await this.reconcileRunRow(userId, row);
    return {
      ...toRunIndexItem(repaired),
      vars: repaired.vars_json
        ? (JSON.parse(repaired.vars_json) as Record<string, unknown>)
        : undefined,
    };
  }

  async saveDoc(
    doc: FlowDocument,
    expectedVersion: number,
    user: FlowOwner,
  ): Promise<SaveOutcome> {
    const existing = this.readFlow();
    if (existing && existing.owner_id !== user.id) {
      return { ok: false, code: 'forbidden' };
    }
    if (!existing && expectedVersion !== 0) {
      return { ok: false, code: 'conflict', currentVersion: 0 };
    }
    if (existing && existing.version !== expectedVersion) {
      return {
        ok: false,
        code: 'conflict',
        currentVersion: existing.version,
      };
    }

    const now = Date.now();
    const version = existing ? existing.version + 1 : 1;
    const clean = sanitizeDocumentForStorage(doc);
    const next: FlowDocument = {
      ...clean,
      id: existing?.id ?? clean.id,
      version,
      meta: {
        ...clean.meta,
        ownerId: user.id,
        createdAt: existing ? existing.created_at : clean.meta.createdAt || now,
        updatedAt: now,
      },
    };
    const serialized = JSON.stringify(next);
    const record = buildFlowIndexRecord(next, user);
    const payload: OutboxPayload = { kind: 'upsert', record };

    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec(
        `INSERT INTO flow (id, owner_id, doc, version, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           owner_id = excluded.owner_id,
           doc = excluded.doc,
           version = excluded.version,
           updated_at = excluded.updated_at`,
        next.id,
        user.id,
        serialized,
        version,
        next.meta.createdAt,
        now,
      );
      this.ctx.storage.sql.exec(
        `INSERT INTO flow_version (flow_id, version, doc, created_at, created_by)
         VALUES (?, ?, ?, ?, ?)`,
        next.id,
        version,
        serialized,
        now,
        user.id,
      );
      this.ctx.storage.sql.exec(
        `DELETE FROM flow_version
         WHERE flow_id = ?
           AND version < (
             SELECT MAX(version) - ? + 1 FROM flow_version WHERE flow_id = ?
           )`,
        next.id,
        VERSION_RETENTION,
        next.id,
      );
      this.enqueue(payload, now);
    });

    const syncedToD1 = await this.flushOutbox();
    return { ok: true, doc: next, version, syncedToD1 };
  }

  async listVersions(userId: string): Promise<FlowVersionSummary[] | null> {
    const existing = this.readFlow();
    if (!existing || existing.owner_id !== userId) return null;

    const rows = this.ctx.storage.sql
      .exec<VersionRow>(
        `SELECT version, doc, created_at, created_by
         FROM flow_version
         WHERE flow_id = ?
         ORDER BY version DESC`,
        existing.id,
      )
      .toArray();

    return rows.map((row) => {
      const doc = JSON.parse(row.doc) as FlowDocument;
      return {
        version: row.version,
        createdAt: row.created_at,
        createdBy: row.created_by ?? undefined,
        nodeCount: doc.nodes.length,
        edgeCount: doc.edges.length,
      };
    });
  }

  async restoreVersion(
    version: number,
    user: FlowOwner,
  ): Promise<SaveOutcome> {
    const existing = this.readFlow();
    if (!existing) return { ok: false, code: 'not_found' };
    if (existing.owner_id !== user.id) return { ok: false, code: 'forbidden' };

    const flowId = existing.id;
    const row = this.ctx.storage.sql
      .exec<VersionRow>(
        'SELECT version, doc, created_at, created_by FROM flow_version WHERE flow_id = ? AND version = ?',
        flowId,
        version,
      )
      .toArray()[0];
    if (!row) return { ok: false, code: 'not_found' };

    const restored = JSON.parse(row.doc) as FlowDocument;
    return this.saveDoc(restored, existing.version, user);
  }

  async getVersion(
    userId: string,
    version: number,
  ): Promise<FlowDocument | null> {
    const existing = this.readFlow();
    if (!existing || existing.owner_id !== userId) return null;

    const row = this.ctx.storage.sql
      .exec<VersionRow>(
        'SELECT version, doc, created_at, created_by FROM flow_version WHERE flow_id = ? AND version = ?',
        existing.id,
        version,
      )
      .toArray()[0];
    return row ? (JSON.parse(row.doc) as FlowDocument) : null;
  }

  async delete(userId: string): Promise<DeleteOutcome> {
    const existing = this.readFlow();
    if (!existing) return { ok: false, code: 'not_found' };
    if (existing.owner_id !== userId) {
      return { ok: false, code: 'forbidden' };
    }

    const flowId = existing.id;
    const now = Date.now();
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec('DELETE FROM flow_version WHERE flow_id = ?', flowId);
      this.ctx.storage.sql.exec('DELETE FROM flow WHERE id = ?', flowId);
      this.enqueue({ kind: 'delete', id: flowId, ownerId: userId }, now);
    });
    await this.flushOutbox();
    return { ok: true };
  }

  private enqueue(payload: OutboxPayload, now: number): void {
    const flowId =
      payload.kind === 'upsert' ? payload.record.id : payload.id;
    this.ctx.storage.sql.exec(
      `INSERT INTO sync_outbox (flow_id, payload, attempts, next_attempt_at, created_at)
       VALUES (?, ?, 0, ?, ?)`,
      flowId,
      JSON.stringify(payload),
      now,
      now,
    );
  }

  /** Returns true when the queue was fully drained. */
  private flushOutbox(): Promise<boolean> {
    if (!this.flushing) {
      this.flushing = this.drainOutbox().finally(() => {
        this.flushing = null;
      });
    }
    return this.flushing.then(() => this.outboxIsEmpty());
  }

  private async drainOutbox(): Promise<void> {
    for (;;) {
      const rows = this.ctx.storage.sql
        .exec<OutboxRow>(
          'SELECT id, payload, attempts FROM sync_outbox ORDER BY id LIMIT ?',
          OUTBOX_BATCH,
        )
        .toArray();
      if (rows.length === 0) return;

      for (const row of rows) {
        try {
          const payload = JSON.parse(row.payload) as OutboxPayload;
          if (payload.kind === 'upsert') {
            await upsertFlowIndex(this.env.EDITOR_DB, payload.record);
          } else {
            await softDeleteFlowIndex(
              this.env.EDITOR_DB,
              payload.id,
              payload.ownerId,
            );
          }
          this.ctx.storage.sql.exec(
            'DELETE FROM sync_outbox WHERE id = ?',
            row.id,
          );
        } catch (error) {
          const attempts = row.attempts + 1;
          const delay = Math.min(60_000 * 2 ** Math.min(attempts, 6), 3_600_000);
          this.ctx.storage.sql.exec(
            'UPDATE sync_outbox SET attempts = ?, next_attempt_at = ? WHERE id = ?',
            attempts,
            Date.now() + delay,
            row.id,
          );
          console.error('flow: D1 projection failed', error);
          await this.ctx.storage.setAlarm(Date.now() + delay);
          return;
        }
      }
    }
  }

  private outboxIsEmpty(): boolean {
    const rows = this.ctx.storage.sql
      .exec<{ count: number }>('SELECT COUNT(*) AS count FROM sync_outbox')
      .toArray();
    return (rows[0]?.count ?? 0) === 0;
  }

  async alarm(): Promise<void> {
    await this.flushOutbox();
  }
}

const TERMINAL_RUN_STATUSES = new Set<string>([
  'succeeded',
  'failed',
  'cancelled',
  'timed_out',
]);

function isTerminalStatus(status: string): boolean {
  return TERMINAL_RUN_STATUSES.has(status);
}

function parseRunCursor(
  cursor?: string,
): { startedAt: number; runId: string } | null {
  if (!cursor) return null;
  const [startedAt, runId] = cursor.split('|');
  const value = Number(startedAt);
  if (!runId || !Number.isFinite(value)) return null;
  return { startedAt: value, runId };
}

function toRunIndexItem(row: RunIndexRow): RunIndexItem {
  return {
    runId: row.run_id,
    flowVersion: row.flow_version,
    status: row.status as ServerRunStatus,
    outcome:
      row.outcome === 'success' || row.outcome === 'failure'
        ? row.outcome
        : undefined,
    startedAt: row.started_at,
    finishedAt: row.finished_at ?? undefined,
    endNodeId: row.end_node_id ?? undefined,
    endNodeLabel: row.end_node_label ?? undefined,
    error: row.error ?? undefined,
    varsTruncated: Boolean(row.vars_truncated),
  };
}
