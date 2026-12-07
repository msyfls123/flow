/**
 * A JSON-serializable reference to a file stored in R2 (or a local data URL in
 * Demo mode). Actions and the RunPanel treat this shape as a file value.
 *
 * `file` is intentionally non-serializable: it keeps the original `File` in
 * memory so downstream actions can read it without base64 overhead. Run state
 * must strip it before persisting (see `stripFilesForStorage`).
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
  /** Original file, available only while the run actor is in memory. */
  file?: File;
  /** True when the body lives only in memory and is lost after a DO restart. */
  transient?: boolean;
}

export function isFileRef(value: unknown): value is FileRef {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item.filename === 'string' &&
    typeof item.mime === 'string' &&
    (typeof item.key === 'string' ||
      typeof item.url === 'string' ||
      typeof item.dataUrl === 'string' ||
      item.file != null ||
      item.transient === true)
  );
}

export function createFileRef(value: {
  key?: string;
  filename: string;
  mime?: string;
  size?: number;
  url?: string;
  dataUrl?: string;
  file?: File;
  transient?: boolean;
}): FileRef {
  return {
    kind: 'file',
    key: value.key,
    filename: value.filename,
    mime: value.mime || 'application/octet-stream',
    size: value.size ?? 0,
    url: value.url,
    dataUrl: value.dataUrl,
    file: value.file,
    transient: value.transient,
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

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

/**
 * Converts a `File` to a data URL lazily. Prefers `FileReader` in the browser
 * and falls back to `arrayBuffer()` in Workers/tests. Results are cached per
 * File instance so polling run state does not re-encode the same bytes.
 */
const fileDataUrlCache = new WeakMap<File, Promise<string>>();

export function fileToDataUrl(file: File): Promise<string> {
  const cached = fileDataUrlCache.get(file);
  if (cached) return cached;
  const pending = convertFileToDataUrl(file);
  fileDataUrlCache.set(file, pending);
  return pending;
}

async function convertFileToDataUrl(file: File): Promise<string> {
  // In Workers there is no DOM; use arrayBuffer + btoa directly. FileReader is
  // the browser path, where it avoids building a large binary string.
  if (typeof window !== 'undefined' && typeof FileReader !== 'undefined') {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error ?? new Error('读取文件失败'));
      reader.readAsDataURL(file);
    });
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  return `data:${file.type || 'application/octet-stream'};base64,${bytesToBase64(
    bytes,
  )}`;
}
