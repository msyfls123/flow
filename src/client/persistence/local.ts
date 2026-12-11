import {
  createFlowId,
  sanitizeDocumentForStorage,
  type FlowDocument,
  type FlowSummary,
  type FlowVersionSummary,
  type ListQuery,
  type Page,
} from '@/common/model';
import { FlowVersionConflictError, type FlowRepository } from './repository';

const INDEX_KEY = 'flow:demo:v1:index';

function documentKey(id: string): string {
  return `flow:demo:v1:flow:${id}`;
}

function toSummary(doc: FlowDocument): FlowSummary {
  return {
    id: doc.id,
    title: doc.meta.title,
    description: doc.meta.description,
    tags: doc.meta.tags,
    ownerId: doc.meta.ownerId,
    version: doc.version,
    nodeCount: doc.nodes.length,
    edgeCount: doc.edges.length,
    updatedAt: doc.meta.updatedAt,
  };
}

export class LocalFlowRepository implements FlowRepository {
  readonly mode = 'demo' as const;

  constructor(private readonly providedStorage?: Storage) {}

  private get storage(): Storage {
    if (this.providedStorage) return this.providedStorage;
    if (typeof window === 'undefined' || !window.localStorage) {
      throw new Error('localStorage is not available');
    }
    return window.localStorage;
  }

  private readIndex(): FlowSummary[] {
    try {
      const raw = this.storage.getItem(INDEX_KEY);
      if (!raw) return [];
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as FlowSummary[]) : [];
    } catch {
      return [];
    }
  }

  private writeIndex(items: FlowSummary[]): void {
    this.storage.setItem(INDEX_KEY, JSON.stringify(items));
  }

  private upsertSummary(doc: FlowDocument): void {
    const next = this.readIndex().filter((item) => item.id !== doc.id);
    next.push(toSummary(doc));
    next.sort((a, b) => b.updatedAt - a.updatedAt);
    this.writeIndex(next);
  }

  private readDocument(id: string): FlowDocument | null {
    try {
      const raw = this.storage.getItem(documentKey(id));
      if (!raw) return null;
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return null;
      const doc = parsed as FlowDocument;
      return doc.id === id ? doc : null;
    } catch {
      return null;
    }
  }

  private writeDocument(doc: FlowDocument): void {
    this.storage.setItem(
      documentKey(doc.id),
      JSON.stringify(sanitizeDocumentForStorage(doc)),
    );
  }

  async list(query: ListQuery = {}): Promise<Page<FlowSummary>> {
    const needle = query.query?.trim().toLowerCase();
    let items = this.readIndex();

    if (needle) {
      items = items.filter((item) => {
        return (
          item.title.toLowerCase().includes(needle) ||
          item.description?.toLowerCase().includes(needle) ||
          item.tags.some((tag) => tag.toLowerCase().includes(needle))
        );
      });
    }

    if (query.tag) {
      const tag = query.tag;
      items = items.filter((item) => item.tags.includes(tag));
    }

    const parsedOffset = query.cursor ? Number.parseInt(query.cursor, 10) : 0;
    const offset = Number.isFinite(parsedOffset) && parsedOffset > 0 ? parsedOffset : 0;
    const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
    const page = items.slice(offset, offset + limit);

    return {
      items: page,
      nextCursor:
        offset + limit < items.length ? String(offset + limit) : undefined,
      total: items.length,
    };
  }

  async get(id: string): Promise<FlowDocument | null> {
    return this.readDocument(id);
  }

  async create(doc: FlowDocument): Promise<FlowDocument> {
    if (this.readDocument(doc.id)) {
      throw new Error(`Flow "${doc.id}" already exists`);
    }

    const now = Date.now();
    const next: FlowDocument = {
      ...sanitizeDocumentForStorage(doc),
      version: 1,
      meta: {
        ...doc.meta,
        createdAt: doc.meta.createdAt || now,
        updatedAt: now,
      },
    };

    this.writeDocument(next);
    this.upsertSummary(next);
    return next;
  }

  async save(doc: FlowDocument, expectedVersion: number): Promise<FlowDocument> {
    const existing = this.readDocument(doc.id);
    const currentVersion = existing?.version ?? 0;

    if (currentVersion !== expectedVersion) {
      throw new FlowVersionConflictError(currentVersion);
    }

    const next: FlowDocument = {
      ...sanitizeDocumentForStorage(doc),
      version: currentVersion + 1,
      meta: {
        ...doc.meta,
        updatedAt: Date.now(),
      },
    };

    this.writeDocument(next);
    this.upsertSummary(next);
    return next;
  }

  async delete(id: string): Promise<void> {
    this.storage.removeItem(documentKey(id));
    this.writeIndex(this.readIndex().filter((item) => item.id !== id));
  }

  async duplicate(id: string): Promise<FlowDocument> {
    const source = this.readDocument(id);
    if (!source) {
      throw new Error(`Flow "${id}" not found`);
    }

    const now = Date.now();
    return this.create({
      ...sanitizeDocumentForStorage(source),
      id: createFlowId(),
      version: 0,
      meta: {
        ...source.meta,
        title: `${source.meta.title} 副本`,
        createdAt: now,
        updatedAt: now,
      },
    });
  }

  async listVersions(): Promise<FlowVersionSummary[]> {
    return [];
  }

  async getVersion(): Promise<FlowDocument | null> {
    return null;
  }

  async restoreVersion(): Promise<FlowDocument> {
    throw new Error('体验版不支持版本历史');
  }
}

/** Shared by the editor actor and the initial-load helper. */
export const demoFlowRepository = new LocalFlowRepository();
