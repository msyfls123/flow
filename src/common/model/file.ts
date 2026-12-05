/**
 * A JSON-serializable reference to a file stored in R2 (or a local data URL in
 * Demo mode). Actions and the RunPanel treat this shape as a file value.
 */
export interface FileRef {
  kind: 'file';
  /** R2 object key. Present for cloud uploads and `r2.*` outputs. */
  key?: string;
  filename: string;
  mime: string;
  size: number;
  /** Public URL (flow-assets.<domain>) or an API URL. */
  url?: string;
  /** Inline preview for local runs. */
  dataUrl?: string;
}

export function isFileRef(value: unknown): value is FileRef {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item.filename === 'string' &&
    typeof item.mime === 'string' &&
    (typeof item.key === 'string' ||
      typeof item.url === 'string' ||
      typeof item.dataUrl === 'string')
  );
}

export function createFileRef(value: {
  key?: string;
  filename: string;
  mime?: string;
  size?: number;
  url?: string;
  dataUrl?: string;
}): FileRef {
  return {
    kind: 'file',
    key: value.key,
    filename: value.filename,
    mime: value.mime || 'application/octet-stream',
    size: value.size ?? 0,
    url: value.url,
    dataUrl: value.dataUrl,
  };
}

export function isImageRef(value: unknown): value is FileRef {
  return isFileRef(value) && value.mime.toLowerCase().startsWith('image/');
}

export function isTextMime(mime: string): boolean {
  const value = mime.toLowerCase();
  return (
    value.startsWith('text/') ||
    value.includes('json') ||
    value.includes('xml') ||
    value.includes('javascript') ||
    value.includes('x-www-form-urlencoded')
  );
}

export function formatBytes(size: number | undefined): string {
  if (size === undefined || !Number.isFinite(size) || size < 0) return '—';
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}
