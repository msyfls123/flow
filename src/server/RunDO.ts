import { DurableObject } from 'cloudflare:workers';
import { createActor } from 'xstate';
import { restoreActor } from 'xstate/persist';
import type { FlowDocument, FlowNode, WaitEvent } from '@/common/model';
import { compileFlow } from '@/common/compiler';
import { createDemoActors } from '@/common/compiler/demoActors';
import type {
  RunApprovalLink,
  RunEventInput,
  RunEventView,
  RunStartInput,
  RunStateView,
  RunWaitingEvent,
  ServerRunStatus,
} from '@/common/run/types';
import type { RunIndexSummary } from '@/common/run/history';
import { flowStub } from './flows';
import {
  createCloudActionRegistry,
  describeEmailError,
  resolveEmailRouting,
  resolveRecipient,
} from './runActions';
import { fileRefsForClient, stripFilesForStorage } from './assets';

const APPROVAL_TTL_MS = 24 * 60 * 60 * 1000;
const PROJECTION_MAX_VARS_BYTES = 256 * 1024;
const PROJECTION_BATCH = 10;

const TERMINAL: ServerRunStatus[] = [
  'succeeded',
  'failed',
  'cancelled',
  'timed_out',
];

function isTerminal(status: ServerRunStatus): boolean {
  return TERMINAL.includes(status);
}

function collectLeafStateIds(value: unknown): string[] {
  const ids: string[] = [];
  const visit = (current: unknown) => {
    if (typeof current === 'string') {
      ids.push(current);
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

function base64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function randomToken(byteLength = 24): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(byteLength)));
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(value),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

async function hmac(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(value),
  );
  return base64Url(new Uint8Array(signature));
}

interface RunRow {
  [key: string]: SqlStorageValue;
  id: string;
  flow_id: string;
  flow_version: number;
  owner_id: string;
  status: ServerRunStatus;
  context: string;
  snapshot: string | null;
  flow_doc: string;
  visited: string;
  origin: string;
  secret: string;
  error: string | null;
  started_at: number;
  finished_at: number | null;
  expires_at: number | null;
}

interface EventRow {
  [key: string]: SqlStorageValue;
  seq: number;
  type: RunEventView['type'];
  node_id: string | null;
  text: string | null;
  payload: string | null;
  created_at: number;
}

interface ApprovalRow {
  [key: string]: SqlStorageValue;
  node_id: string;
  event_name: string;
  nonce: string;
  expires_at: number;
}

interface ProjectionRow {
  [key: string]: SqlStorageValue;
  run_id: string;
  payload: string;
  attempts: number;
}

interface TimerRow {
  [key: string]: SqlStorageValue;
  id: string;
  due_at: number;
}

export type RunEventResult =
  | { ok: true; state: RunStateView }
  | { ok: false; code: string; message: string; state: RunStateView };

export class RunDO extends DurableObject<Env> {
  private actor: ReturnType<typeof createActor> | null = null;
  private doc: FlowDocument | null = null;
  private runId = '';
  private visited = new Set<string>();
  private timerFns = new Map<string, () => void>();
  private timerSeq = 0;
  private approvalsInFlight: Promise<void> | null = null;
  private actorInit: Promise<void> | null = null;
  private projectionFlush: Promise<void> | null = null;

  private readonly clock = {
    now: () => Date.now(),
    setTimeout: (fn: (...args: unknown[]) => void, timeout: number) =>
      this.setTimer(fn, timeout),
    clearTimeout: (id: unknown) => this.clearTimer(String(id)),
  };

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.migrate();
    });
  }

  private migrate(): void {
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS run (
        id TEXT PRIMARY KEY,
        flow_id TEXT NOT NULL,
        flow_version INTEGER NOT NULL,
        owner_id TEXT NOT NULL,
        status TEXT NOT NULL,
        context TEXT NOT NULL,
        snapshot TEXT,
        flow_doc TEXT NOT NULL,
        visited TEXT NOT NULL DEFAULT '[]',
        origin TEXT NOT NULL DEFAULT '',
        secret TEXT NOT NULL DEFAULT '',
        error TEXT,
        started_at INTEGER NOT NULL,
        finished_at INTEGER,
        expires_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS run_event (
        run_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        type TEXT NOT NULL,
        node_id TEXT,
        text TEXT,
        payload TEXT,
        created_at INTEGER NOT NULL,
        event_id TEXT,
        PRIMARY KEY (run_id, seq)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_run_event_event_id
        ON run_event (run_id, event_id) WHERE event_id IS NOT NULL;
      CREATE TABLE IF NOT EXISTS approval (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        node_id TEXT NOT NULL,
        event_name TEXT NOT NULL,
        status TEXT NOT NULL,
        token_hash TEXT NOT NULL,
        nonce TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS timer (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        due_at INTEGER NOT NULL,
        event TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS run_projection (
        run_id TEXT PRIMARY KEY,
        payload TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        next_attempt_at INTEGER NOT NULL
      );
    `);
  }

  private readRun(): RunRow | null {
    const rows = this.ctx.storage.sql
      .exec<RunRow>('SELECT * FROM run LIMIT 1')
      .toArray();
    return rows[0] ?? null;
  }

  private bind(row: RunRow): void {
    this.runId = row.id;
    this.doc = JSON.parse(row.flow_doc) as FlowDocument;
    this.visited = new Set(JSON.parse(row.visited) as string[]);
  }

  private baseProjection(
    row: RunRow,
    status: ServerRunStatus,
    extra: Partial<RunIndexSummary> = {},
  ): RunIndexSummary {
    return {
      runId: row.id,
      flowId: row.flow_id,
      flowVersion: row.flow_version,
      ownerId: row.owner_id,
      status,
      startedAt: row.started_at,
      ...extra,
    };
  }

  private finishProjection(
    row: RunRow,
    status: ServerRunStatus,
    context: {
      vars?: Record<string, unknown>;
      meta?: { outcome?: 'success' | 'failure'; errorNodeId?: string };
    },
    value: unknown,
    finishedAt: number | null,
    error: string | null,
  ): RunIndexSummary {
    const leaves = collectLeafStateIds(value);
    const endNodeId =
      context.meta?.errorNodeId ??
      leaves[0] ??
      [...this.visited].pop() ??
      undefined;
    const endNode = endNodeId
      ? this.doc?.nodes.find((node) => node.id === endNodeId)
      : undefined;
    const sanitized = stripFilesForStorage(
      context.vars ?? {},
    ) as Record<string, unknown>;
    const serialized = JSON.stringify(sanitized);
    const varsTruncated = serialized.length > PROJECTION_MAX_VARS_BYTES;

    return this.baseProjection(row, status, {
      outcome: context.meta?.outcome,
      finishedAt: finishedAt ?? Date.now(),
      endNodeId,
      endNodeLabel: endNode?.data.label?.trim() || endNodeId,
      error: error ?? undefined,
      vars: varsTruncated ? undefined : sanitized,
      varsTruncated,
    });
  }

  private project(summary: RunIndexSummary): void {
    const now = Date.now();
    this.ctx.storage.sql.exec(
      `INSERT INTO run_projection (run_id, payload, attempts, next_attempt_at)
       VALUES (?, ?, 0, ?)
       ON CONFLICT(run_id) DO UPDATE SET
         payload = excluded.payload,
         attempts = 0,
         next_attempt_at = excluded.next_attempt_at`,
      summary.runId,
      JSON.stringify(summary),
      now,
    );
    this.scheduleAlarm();
    void this.flushProjections();
  }

  private flushProjections(): Promise<void> {
    if (!this.projectionFlush) {
      this.projectionFlush = this.drainProjections().finally(() => {
        this.projectionFlush = null;
      });
    }
    return this.projectionFlush;
  }

  private async drainProjections(): Promise<void> {
    for (;;) {
      const rows = this.ctx.storage.sql
        .exec<ProjectionRow>(
          `SELECT run_id, payload, attempts FROM run_projection
           WHERE next_attempt_at <= ? ORDER BY next_attempt_at LIMIT ?`,
          Date.now(),
          PROJECTION_BATCH,
        )
        .toArray();
      if (rows.length === 0) {
        this.scheduleAlarm();
        return;
      }

      for (const row of rows) {
        try {
          const summary = JSON.parse(row.payload) as RunIndexSummary;
          await flowStub(this.env, summary.flowId).upsertRun(summary);
          // A newer snapshot (e.g. the terminal projection written while this
          // RPC was in flight) replaces the row in place. Only delete the
          // payload we actually delivered so the newer one is sent next pass.
          this.ctx.storage.sql.exec(
            'DELETE FROM run_projection WHERE run_id = ? AND payload = ?',
            row.run_id,
            row.payload,
          );
        } catch (error) {
          const attempts = row.attempts + 1;
          const delay = Math.min(
            60_000 * 2 ** Math.min(attempts, 6),
            3_600_000,
          );
          this.ctx.storage.sql.exec(
            `UPDATE run_projection SET attempts = ?, next_attempt_at = ?
             WHERE run_id = ? AND payload = ?`,
            attempts,
            Date.now() + delay,
            row.run_id,
            row.payload,
          );
          console.error('run: FlowDO run projection failed', error);
          this.scheduleAlarm();
          return;
        }
      }
    }
  }

  async start(input: RunStartInput): Promise<RunStateView> {
    const existing = this.readRun();
    if (existing) {
      this.bind(existing);
      await this.ensureActor();
      return this.getState();
    }

    const now = Date.now();
    const secret = randomToken(32);
    this.runId = input.runId;
    this.ctx.storage.sql.exec(
      `INSERT INTO run (
         id, flow_id, flow_version, owner_id, status, context, snapshot,
         flow_doc, visited, origin, secret, error, started_at, finished_at, expires_at
       ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, '[]', ?, ?, NULL, ?, NULL, ?)`,
      this.runId,
      input.flowId,
      input.flowVersion,
      input.ownerId,
      'running',
      JSON.stringify({ vars: input.vars ?? {} }),
      JSON.stringify(input.doc),
      input.origin,
      secret,
      now,
      now + 30 * 24 * 60 * 60 * 1000,
    );
    this.bind(this.readRun()!);
    this.appendEvent('status', '开始运行');
    this.project(this.baseProjection(this.readRun()!, 'running'));
    await this.ensureActor();
    return this.getState();
  }

  private async ensureActor(): Promise<void> {
    if (this.actor) return;
    if (!this.actorInit) {
      this.actorInit = this.initActor().finally(() => {
        this.actorInit = null;
      });
    }
    return this.actorInit;
  }

  private async initActor(): Promise<void> {
    if (this.actor) return;
    const row = this.readRun();
    if (!row || isTerminal(row.status)) return;
    this.bind(row);
    const context = JSON.parse(row.context) as {
      vars?: Record<string, unknown>;
    };

    const registry = createCloudActionRegistry(this.env, {
      runId: row.id,
      flowId: row.flow_id,
      nodeId: '',
    });
    const compiled = compileFlow(this.doc!, {
      mode: 'cloud',
      registry,
      actors: createDemoActors(this.doc!, registry),
      initialVars: context.vars ?? {},
      onStateEnter: (nodeId) => this.onStateEnter(nodeId),
    });
    if (!compiled.ok || !compiled.machine) {
      this.fail(
        'COMPILE_FAILED',
        compiled.diagnostics.find((item) => item.severity === 'error')
          ?.message ?? '流程无法编译',
      );
      return;
    }

    if (row.snapshot && !isTerminal(row.status)) {
      this.ctx.storage.sql.exec(
        'DELETE FROM timer WHERE run_id = ?',
        row.id,
      );
      this.timerFns.clear();
      this.actor = restoreActor(
        compiled.machine,
        JSON.parse(row.snapshot),
        { clock: this.clock },
      );
    } else {
      this.actor = createActor(compiled.machine, { clock: this.clock });
    }

    this.actor.subscribe((snapshot) => {
      this.onSnapshot(snapshot);
    });
    this.actor.start();
  }

  private onStateEnter(nodeId: string): void {
    const node = this.doc?.nodes.find((item) => item.id === nodeId);
    const label = node?.data.label?.trim() || nodeId;
    this.appendEvent(
      'state',
      `状态 → ${label}${label !== nodeId ? ` (${nodeId})` : ''}`,
      nodeId,
    );
    if (!this.visited.has(nodeId)) {
      this.visited.add(nodeId);
      this.ctx.storage.sql.exec(
        'UPDATE run SET visited = ? WHERE id = ?',
        JSON.stringify([...this.visited]),
        this.runId,
      );
    }
  }

  private onSnapshot(snapshot: {
    status: string;
    value: unknown;
    context: { vars?: Record<string, unknown>; meta?: { outcome?: string; errorNodeId?: string } };
    error?: unknown;
  }): void {
    if (!this.actor || !this.runId) return;
    const row = this.readRun();
    if (!row) return;

    const persisted = this.actor.getPersistedSnapshot();
    const context = snapshot.context ?? {};
    const status = this.deriveStatus(snapshot);
    const finishedAt = isTerminal(status) ? Date.now() : null;
    const actionError =
      typeof context.vars?.error === 'string' ? context.vars.error : null;
    const error =
      status === 'failed'
        ? ((snapshot.error as { message?: string } | undefined)?.message ??
          actionError ??
          (context.meta?.errorNodeId ? '运行失败' : null))
        : null;

    // `File` objects cannot be JSON.stringify'd. Transient FileRefs keep their
    // metadata but lose their body here; the run warns users about that.
    const storedContext = stripFilesForStorage({
      vars: context.vars ?? {},
      meta: context.meta ?? {},
    });
    const storedSnapshot = stripFilesForStorage(persisted);

    this.ctx.storage.sql.exec(
      `UPDATE run SET status = ?, context = ?, snapshot = ?, visited = ?,
         error = ?, finished_at = ? WHERE id = ?`,
      status,
      JSON.stringify(storedContext),
      JSON.stringify(storedSnapshot),
      JSON.stringify([...this.visited]),
      error,
      finishedAt,
      this.runId,
    );

    if (status !== row.status) {
      if (status === 'waiting') {
        this.project(this.baseProjection(row, 'waiting'));
      } else if (isTerminal(status)) {
        this.project(
          this.finishProjection(
            row,
            status,
            context as {
              vars?: Record<string, unknown>;
              meta?: {
                outcome?: 'success' | 'failure';
                errorNodeId?: string;
              };
            },
            snapshot.value,
            finishedAt,
            error,
          ),
        );
      }
      this.appendEvent('status', statusText(status, context.meta ?? {}));
      // Action/invoke failures never populate `snapshot.error`; the message is
      // stored in `context.vars.error` by the error entry action.
      if (status === 'failed' && error && error !== '运行失败') {
        this.appendEvent('error', error);
      }
    }
    if (status === 'waiting') {
      void this.ensureApprovals(snapshot.value);
    }
    if (isTerminal(status)) {
      this.clearAllTimers();
    }
  }

  private deriveStatus(snapshot: {
    status: string;
    value: unknown;
    context?: { meta?: { outcome?: string } };
  }): ServerRunStatus {
    if (snapshot.status === 'done') {
      return snapshot.context?.meta?.outcome === 'failure'
        ? 'failed'
        : 'succeeded';
    }
    if (snapshot.status === 'error') return 'failed';
    if (snapshot.status === 'active') {
      const leaves = collectLeafStateIds(snapshot.value);
      const waiting = leaves.some((id) => {
        const node = this.doc?.nodes.find((item) => item.id === id);
        return node?.data.execution?.kind === 'wait';
      });
      return waiting ? 'waiting' : 'running';
    }
    return 'running';
  }

  private fail(code: string, message: string): void {
    this.appendEvent('error', message, undefined, { code });
    const failedAt = Date.now();
    this.ctx.storage.sql.exec(
      `UPDATE run SET status = 'failed', error = ?, finished_at = ? WHERE id = ?`,
      message,
      failedAt,
      this.runId,
    );
    const row = this.readRun();
    if (row) {
      const context = JSON.parse(row.context) as {
        vars?: Record<string, unknown>;
        meta?: { outcome?: 'success' | 'failure'; errorNodeId?: string };
      };
      this.project(
        this.finishProjection(row, 'failed', context, undefined, failedAt, message),
      );
    }
  }

  private async ensureApprovals(value: unknown): Promise<void> {
    if (this.approvalsInFlight) return this.approvalsInFlight;
    this.approvalsInFlight = this.createApprovals(value).finally(() => {
      this.approvalsInFlight = null;
    });
    return this.approvalsInFlight;
  }

  private async createApprovals(value: unknown): Promise<void> {
    const row = this.readRun();
    if (!row || !this.doc) return;
    const leaves = collectLeafStateIds(value);
    for (const nodeId of leaves) {
      const node = this.doc.nodes.find((item) => item.id === nodeId);
      const execution = node?.data.execution;
      if (!node || execution?.kind !== 'wait') continue;
      if (execution.wait.kind !== 'human') continue;

      for (const event of execution.wait.events) {
        const existing = this.ctx.storage.sql
          .exec<{ id: string }>(
            `SELECT id FROM approval
             WHERE run_id = ? AND node_id = ? AND event_name = ? AND status = 'pending'
             LIMIT 1`,
            row.id,
            node.id,
            event.name,
          )
          .toArray()[0];
        if (existing) continue;

        const nonce = randomToken(16);
        const token = await this.buildApprovalToken(
          row.secret,
          row.id,
          node.id,
          event.name,
          nonce,
        );
        const tokenHash = await sha256Hex(token);
        const expiresAt = Date.now() + APPROVAL_TTL_MS;
        this.ctx.storage.sql.exec(
          `INSERT INTO approval (
             id, run_id, node_id, event_name, status, token_hash, nonce,
             expires_at, created_at
           ) VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, ?)`,
          crypto.randomUUID(),
          row.id,
          node.id,
          event.name,
          tokenHash,
          nonce,
          expiresAt,
          Date.now(),
        );
        const url = approvalUrl(row.origin, token);
        this.appendEvent(
          'approval',
          `待审批：${node.data.label} / ${event.label ?? event.name}`,
          node.id,
          { name: event.name, label: event.label ?? event.name, url },
        );
        await this.sendApprovalEmail(node, event, url);
      }
    }
  }

  private async sendApprovalEmail(
    node: FlowNode,
    event: WaitEvent,
    url: string,
  ): Promise<void> {
    const email = this.env.EMAIL;
    if (!email) return;
    const routing = resolveEmailRouting(this.env);
    const assignee = node.data.execution?.kind === 'wait'
      ? node.data.execution.wait.kind === 'human'
        ? node.data.execution.wait.assignee
        : undefined
      : undefined;
    const recipient = resolveRecipient(
      assignee ?? '',
      routing.allowedRecipients,
    );
    if (!recipient) return;
    try {
      await email.send({
        to: recipient.to,
        from: routing.from,
        subject: `[flow] 需要审批：${node.data.label}`,
        text: `节点「${node.data.label}」等待「${event.label ?? event.name}」。点击链接处理：\n${url}`,
        html: `<p>节点「${node.data.label}」等待「${event.label ?? event.name}」。</p><p><a href="${url}">处理审批</a></p>`,
      });
    } catch (error) {
      this.appendEvent(
        'error',
        `审批邮件：${describeEmailError(error, routing.from)}`,
        node.id,
      );
    }
  }

  private waitingNodes(): Array<{ node: FlowNode; events: WaitEvent[] }> {
    if (!this.doc) return [];
    const row = this.readRun();
    const snapshot = row?.snapshot ? JSON.parse(row.snapshot) : null;
    const leaves = collectLeafStateIds(snapshot?.value);
    const result: Array<{ node: FlowNode; events: WaitEvent[] }> = [];
    for (const id of leaves) {
      const node = this.doc.nodes.find((item) => item.id === id);
      const execution = node?.data.execution;
      if (!node || execution?.kind !== 'wait') continue;
      if (execution.wait.kind === 'delay') continue;
      result.push({ node, events: execution.wait.events });
    }
    return result;
  }

  private waitingEvents(): RunWaitingEvent[] {
    return this.waitingNodes().flatMap(({ node, events }) =>
      events.map((event) => ({
        name: event.name,
        label: event.label,
        nodeId: node.id,
      })),
    );
  }

  private async pendingApprovals(): Promise<RunApprovalLink[]> {
    const row = this.readRun();
    if (!row || isTerminal(row.status)) return [];
    const rows = this.ctx.storage.sql
      .exec<ApprovalRow>(
        `SELECT node_id, event_name, nonce, expires_at FROM approval
         WHERE run_id = ? AND status = 'pending' AND expires_at > ?
         ORDER BY created_at`,
        row.id,
        Date.now(),
      )
      .toArray();
    const links: RunApprovalLink[] = [];
    for (const approval of rows) {
      const token = await this.buildApprovalToken(
        row.secret,
        row.id,
        approval.node_id,
        approval.event_name,
        approval.nonce,
      );
      links.push({
        nodeId: approval.node_id,
        eventName: approval.event_name,
        url: approvalUrl(row.origin, token),
        expiresAt: approval.expires_at,
      });
    }
    return links;
  }

  async getState(ownerId?: string): Promise<RunStateView> {
    const row = this.readRun();
    if (!row) throw new Error('run not found');
    if (ownerId && row.owner_id !== ownerId) throw new Error('forbidden');
    this.bind(row);

    let value: unknown = undefined;
    if (this.actor) {
      value = this.actor.getSnapshot().value;
    } else if (row.snapshot) {
      value = (JSON.parse(row.snapshot) as { value?: unknown }).value;
    }

    const events = this.ctx.storage.sql
      .exec<EventRow>(
        `SELECT seq, type, node_id, text, payload, created_at
         FROM run_event WHERE run_id = ? ORDER BY seq DESC LIMIT 2000`,
        row.id,
      )
      .toArray()
      .reverse()
      .map((event) => ({
        seq: event.seq,
        type: event.type,
        nodeId: event.node_id ?? undefined,
        text: event.text ?? '',
        payload: event.payload ? JSON.parse(event.payload) : undefined,
        at: event.created_at,
      }));

    const context = JSON.parse(row.context) as {
      vars?: Record<string, unknown>;
      meta?: { outcome?: 'success' | 'failure'; errorNodeId?: string };
    };
    const liveVars = (
      this.actor?.getSnapshot() as
        | { context?: { vars?: Record<string, unknown> } }
        | undefined
    )?.context?.vars;
    const sourceVars = liveVars ?? context.vars ?? {};
    let vars: Record<string, unknown>;
    try {
      vars = (await fileRefsForClient(sourceVars)) as Record<string, unknown>;
    } catch {
      // Never fail the whole poll because a preview conversion failed.
      vars = stripFilesForStorage(sourceVars) as Record<string, unknown>;
    }

    // Approvals are generated asynchronously when the actor enters a human
    // wait state. Make sure a freshly-read state includes them.
    if (this.approvalsInFlight) await this.approvalsInFlight;

    return {
      id: row.id,
      flowId: row.flow_id,
      flowVersion: row.flow_version,
      status: row.status,
      value,
      vars,
      currentNodeIds: collectLeafStateIds(value),
      visited: [...this.visited],
      waitingEvents: this.waitingEvents(),
      outcome: context.meta?.outcome,
      errorNodeId: context.meta?.errorNodeId,
      error: row.error ? { code: 'RUN_FAILED', message: row.error } : undefined,
      startedAt: row.started_at,
      finishedAt: row.finished_at ?? undefined,
      events,
      approvals: await this.pendingApprovals(),
    };
  }

  /**
   * Rebuilds the FlowDO run-index summary from the stored run row. Used to
   * repair rows whose terminal projection was lost before the delivery race
   * was fixed.
   */
  async resyncIndex(ownerId: string): Promise<RunIndexSummary | null> {
    const row = this.readRun();
    if (!row || row.owner_id !== ownerId || !isTerminal(row.status)) {
      return null;
    }
    this.bind(row);
    const context = JSON.parse(row.context) as {
      vars?: Record<string, unknown>;
      meta?: { outcome?: 'success' | 'failure'; errorNodeId?: string };
    };
    const snapshot = row.snapshot
      ? (JSON.parse(row.snapshot) as { value?: unknown })
      : null;
    return this.finishProjection(
      row,
      row.status,
      context,
      snapshot?.value,
      row.finished_at,
      row.error,
    );
  }

  async sendEvent(input: RunEventInput): Promise<RunEventResult> {
    const row = this.readRun();
    if (!row) {
      return {
        ok: false,
        code: 'RUN_NOT_FOUND',
        message: '运行不存在',
        state: await this.getState(),
      };
    }
    this.bind(row);
    const state = await this.getState();
    if (isTerminal(row.status)) {
      return { ok: true, state };
    }
    if (input.eventId) {
      const duplicate = this.ctx.storage.sql
        .exec<{ seq: number }>(
          'SELECT seq FROM run_event WHERE run_id = ? AND event_id = ? LIMIT 1',
          row.id,
          input.eventId,
        )
        .toArray()[0];
      if (duplicate) return { ok: true, state };
    }

    const allowed = state.waitingEvents.map((event) => event.name);
    if (!allowed.includes(input.type)) {
      return {
        ok: false,
        code: 'EVENT_NOT_ALLOWED',
        message: `事件 ${input.type} 不在当前等待列表中`,
        state,
      };
    }

    this.appendEvent(
      'event',
      `↑ ${input.type} ${input.payload ? JSON.stringify(input.payload) : ''}`,
      undefined,
      input.payload,
      input.eventId,
    );
    await this.ensureActor();
    if (!this.actor) {
      return {
        ok: false,
        code: 'RUN_NOT_ACTIVE',
        message: '运行已结束',
        state: await this.getState(),
      };
    }
    this.actor.send({ type: input.type, ...(input.payload ?? {}) });
    this.ctx.storage.sql.exec(
      `UPDATE approval SET status = 'used'
       WHERE run_id = ? AND event_name = ? AND status = 'pending'`,
      row.id,
      input.type,
    );
    return { ok: true, state: await this.getState() };
  }

  async cancel(ownerId: string): Promise<RunStateView> {
    const row = this.readRun();
    if (!row) throw new Error('run not found');
    if (row.owner_id !== ownerId) throw new Error('forbidden');
    this.bind(row);
    if (isTerminal(row.status)) return this.getState();

    const actorSnapshot = this.actor?.getSnapshot() as
      | {
          context?: {
            vars?: Record<string, unknown>;
            meta?: { outcome?: 'success' | 'failure'; errorNodeId?: string };
          };
          value?: unknown;
        }
      | undefined;
    const fallbackContext = JSON.parse(row.context) as {
      vars?: Record<string, unknown>;
      meta?: { outcome?: 'success' | 'failure'; errorNodeId?: string };
    };
    const context = actorSnapshot?.context ?? fallbackContext;
    const value =
      actorSnapshot?.value ??
      (row.snapshot
        ? (JSON.parse(row.snapshot) as { value?: unknown }).value
        : undefined);
    const cancelledAt = Date.now();

    this.actor?.stop();
    this.actor = null;
    this.clearAllTimers();
    this.ctx.storage.sql.exec(
      `UPDATE run SET status = 'cancelled', finished_at = ? WHERE id = ?`,
      cancelledAt,
      row.id,
    );
    this.appendEvent('status', '运行已取消');
    this.project(
      this.finishProjection(
        row,
        'cancelled',
        context,
        value,
        cancelledAt,
        row.error,
      ),
    );
    return this.getState();
  }

  async describeApproval(
    token: string,
  ): Promise<
    | {
        ok: true;
        eventName: string;
        eventLabel?: string;
        nodeLabel?: string;
        expiresAt: number;
      }
    | { ok: false; code: string; message: string }
  > {
    const row = this.readRun();
    if (!row) return { ok: false, code: 'RUN_NOT_FOUND', message: '运行不存在' };
    this.bind(row);

    const tokenHash = await sha256Hex(token);
    const approval = this.ctx.storage.sql
      .exec<ApprovalRow & { status: string }>(
        `SELECT node_id, event_name, nonce, expires_at, status
         FROM approval WHERE run_id = ? AND token_hash = ? LIMIT 1`,
        row.id,
        tokenHash,
      )
      .toArray()[0];
    if (!approval) {
      return { ok: false, code: 'INVALID_APPROVAL', message: '审批链接无效' };
    }
    if (approval.status !== 'pending' || approval.expires_at <= Date.now()) {
      return { ok: false, code: 'APPROVAL_EXPIRED', message: '审批链接已失效' };
    }

    const node = this.doc?.nodes.find((item) => item.id === approval.node_id);
    const execution = node?.data.execution;
    const event =
      execution?.kind === 'wait' && execution.wait.kind !== 'delay'
        ? execution.wait.events.find(
            (item) => item.name === approval.event_name,
          )
        : undefined;
    return {
      ok: true,
      eventName: approval.event_name,
      eventLabel: event?.label,
      nodeLabel: node?.data.label,
      expiresAt: approval.expires_at,
    };
  }

  async handleApproval(
    token: string,
  ): Promise<{ ok: true; state: RunStateView } | { ok: false; code: string; message: string }> {
    const row = this.readRun();
    if (!row) return { ok: false, code: 'RUN_NOT_FOUND', message: '运行不存在' };
    this.bind(row);

    const parts = token.split('.');
    if (parts.length !== 3 || parts[0] !== row.id) {
      return { ok: false, code: 'INVALID_APPROVAL', message: '审批链接无效' };
    }
    const [, nonce, signature] = parts;
    const tokenHash = await sha256Hex(token);
    const approval = this.ctx.storage.sql
      .exec<ApprovalRow & { status: string }>(
        `SELECT node_id, event_name, nonce, expires_at, status
         FROM approval WHERE run_id = ? AND token_hash = ? LIMIT 1`,
        row.id,
        tokenHash,
      )
      .toArray()[0];
    if (!approval || approval.status !== 'pending' || approval.expires_at <= Date.now()) {
      return { ok: false, code: 'APPROVAL_EXPIRED', message: '审批链接已失效' };
    }
    const expected = await this.buildApprovalToken(
      row.secret,
      row.id,
      approval.node_id,
      approval.event_name,
      nonce,
    );
    if (expected !== token) {
      return { ok: false, code: 'INVALID_APPROVAL', message: '审批链接无效' };
    }

    this.ctx.storage.sql.exec(
      `UPDATE approval SET status = 'used' WHERE run_id = ? AND token_hash = ?`,
      row.id,
      tokenHash,
    );
    const result = await this.sendEvent({
      type: approval.event_name,
      payload: { approval: true },
    });
    if (!result.ok) {
      return { ok: false, code: result.code, message: result.message };
    }
    return { ok: true, state: result.state };
  }

  private async buildApprovalToken(
    secret: string,
    runId: string,
    nodeId: string,
    eventName: string,
    nonce: string,
  ): Promise<string> {
    const signature = await hmac(
      secret,
      `${runId}:${nodeId}:${eventName}:${nonce}`,
    );
    return `${runId}.${nonce}.${signature}`;
  }

  private appendEvent(
    type: RunEventView['type'],
    text: string,
    nodeId?: string,
    payload?: unknown,
    eventId?: string,
  ): void {
    const row = this.readRun();
    if (!row) return;
    const next = this.ctx.storage.sql
      .exec<{ seq: number }>(
        'SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM run_event WHERE run_id = ?',
        row.id,
      )
      .toArray()[0]?.seq ?? 1;
    try {
      this.ctx.storage.sql.exec(
        `INSERT INTO run_event (
           run_id, seq, type, node_id, text, payload, created_at, event_id
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        row.id,
        next,
        type,
        nodeId ?? null,
        text,
        payload === undefined ? null : JSON.stringify(payload),
        Date.now(),
        eventId ?? null,
      );
    } catch (error) {
      console.error('run: failed to append event', error);
    }
  }

  private setTimer(fn: (...args: unknown[]) => void, timeout: number): string {
    const id = `${this.runId}:${++this.timerSeq}`;
    const dueAt = Date.now() + Math.max(0, timeout);
    this.ctx.storage.sql.exec(
      `INSERT OR REPLACE INTO timer (id, run_id, due_at, event)
       VALUES (?, ?, ?, 'after')`,
      id,
      this.runId,
      dueAt,
    );
    this.timerFns.set(id, () => fn());
    this.scheduleAlarm();
    return id;
  }

  private clearTimer(id: string): void {
    this.timerFns.delete(id);
    this.ctx.storage.sql.exec('DELETE FROM timer WHERE id = ?', id);
    this.scheduleAlarm();
  }

  private clearAllTimers(): void {
    this.timerFns.clear();
    this.ctx.storage.sql.exec('DELETE FROM timer WHERE run_id = ?', this.runId);
  }

  private scheduleAlarm(): void {
    if (!this.runId) return;
    const nextTimer = this.ctx.storage.sql
      .exec<{ due: number | null }>(
        'SELECT MIN(due_at) AS due FROM timer WHERE run_id = ?',
        this.runId,
      )
      .toArray()[0]?.due;
    const nextProjection = this.ctx.storage.sql
      .exec<{ due: number | null }>(
        'SELECT MIN(next_attempt_at) AS due FROM run_projection',
      )
      .toArray()[0]?.due;
    const candidates = [nextTimer, nextProjection].filter(
      (value): value is number => value != null,
    );
    if (candidates.length > 0) {
      void this.ctx.storage.setAlarm(
        Math.max(Math.min(...candidates), Date.now()),
      );
    }
  }

  async alarm(): Promise<void> {
    const row = this.readRun();
    if (row) this.bind(row);
    await this.flushProjections();
    if (!row || isTerminal(row.status)) {
      this.scheduleAlarm();
      return;
    }
    await this.ensureActor();
    const now = Date.now();
    const due = this.ctx.storage.sql
      .exec<TimerRow>(
        'SELECT id, due_at FROM timer WHERE run_id = ? AND due_at <= ? ORDER BY due_at',
        row.id,
        now,
      )
      .toArray();
    for (const timer of due) {
      this.ctx.storage.sql.exec('DELETE FROM timer WHERE id = ?', timer.id);
      const fn = this.timerFns.get(timer.id);
      this.timerFns.delete(timer.id);
      if (fn) fn();
    }
    this.scheduleAlarm();
  }
}

function approvalUrl(origin: string, token: string): string {
  const base = origin || 'http://localhost:4321';
  return `${base.replace(/\/$/, '')}/api/approvals/${encodeURIComponent(token)}`;
}

function statusText(
  status: ServerRunStatus,
  meta: { outcome?: string; errorNodeId?: string },
): string {
  switch (status) {
    case 'waiting':
      return '等待事件或人工反馈';
    case 'succeeded':
      return '运行完成';
    case 'failed':
      return meta.errorNodeId
        ? `运行失败（节点 ${meta.errorNodeId}）`
        : '运行失败';
    case 'cancelled':
      return '运行已取消';
    case 'timed_out':
      return '运行超时';
    case 'running':
      return '运行中';
    default:
      return status;
  }
}
