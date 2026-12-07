import {
  fileToDataUrl,
  isFileRef,
  type FileRef,
} from '@/common/model';

const DEFAULT_PUBLIC_BASE_URL = 'https://flow-assets.ebichu.cc';

/** Public base URL for the flow-assets R2 bucket. */
export function publicAssetBaseUrl(env: Env): string {
  const raw = (env as unknown as { R2_PUBLIC_BASE_URL?: string })
    .R2_PUBLIC_BASE_URL;
  return (raw?.trim() || DEFAULT_PUBLIC_BASE_URL).replace(/\/$/, '');
}

export function publicAssetUrl(env: Env, key: string): string {
  return `${publicAssetBaseUrl(env)}/${key
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/')}`;
}

/** Extracts an R2 key from a public asset URL, or null for other URLs. */
export function assetKeyFromUrl(env: Env, value: string): string | null {
  const base = `${publicAssetBaseUrl(env)}/`;
  if (!value.startsWith(base)) return null;
  const path = value
    .slice(base.length)
    .split('#')[0]
    .split('?')[0];
  return path
    .split('/')
    .map((segment) => decodeURIComponent(segment))
    .join('/');
}

/**
 * Resolves a runtime value to an R2 key. Accepts a key, a public asset URL, a
 * `FileRef`, or an object with `key`/`url`.
 */
export function resolveR2KeyFromValue(
  env: Env,
  value: unknown,
): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    return assetKeyFromUrl(env, trimmed) ?? trimmed;
  }
  if (isFileRef(value)) {
    if (value.key) return value.key;
    if (value.url) return assetKeyFromUrl(env, value.url);
    return null;
  }
  if (value && typeof value === 'object') {
    const item = value as Record<string, unknown>;
    if (typeof item.key === 'string' && item.key.trim()) {
      return item.key.trim();
    }
    if (typeof item.url === 'string') {
      return assetKeyFromUrl(env, item.url) ?? item.url;
    }
  }
  return null;
}

function decodeDataUrl(
  value: string,
): { bytes: ArrayBuffer; mime: string } | null {
  const match = /^data:([^;,]*)(;base64)?,([\s\S]*)$/.exec(value);
  if (!match) return null;
  const mime = match[1] || 'application/octet-stream';
  const payload = match[3];
  if (match[2]) {
    const binary = atob(payload);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return { bytes: bytes.buffer, mime };
  }
  return {
    bytes: new TextEncoder().encode(decodeURIComponent(payload)).buffer,
    mime,
  };
}

export interface ReadFileResult {
  bytes: ArrayBuffer;
  filename: string;
  mime: string;
  size: number;
}

async function readKey(
  env: Env,
  key: string,
): Promise<ReadFileResult | null> {
  const object = await env.FLOW_ASSETS.get(key);
  if (!object) return null;
  return {
    bytes: await object.arrayBuffer(),
    filename: key.split('/').pop() || 'file',
    mime: object.httpMetadata?.contentType ?? 'application/octet-stream',
    size: object.size,
  };
}

/**
 * Reads a runtime file value (FileRef, public URL, R2 key or data URL) into
 * bytes. Returns null when the value does not point at a readable file.
 */
export async function readFileValue(
  env: Env,
  value: unknown,
): Promise<ReadFileResult | null> {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const data = decodeDataUrl(trimmed);
    if (data) {
      return {
        bytes: data.bytes,
        filename: 'file',
        mime: data.mime,
        size: data.bytes.byteLength,
      };
    }
    const key = assetKeyFromUrl(env, trimmed) ?? trimmed;
    return readKey(env, key);
  }

  if (isFileRef(value)) {
    if (value.file) {
      return {
        bytes: await value.file.arrayBuffer(),
        filename: value.filename || value.file.name,
        mime: value.mime || value.file.type || 'application/octet-stream',
        size: value.size || value.file.size,
      };
    }
    if (value.dataUrl) {
      const data = decodeDataUrl(value.dataUrl);
      if (data) {
        return {
          bytes: data.bytes,
          filename: value.filename,
          mime: value.mime || data.mime,
          size: value.size || data.bytes.byteLength,
        };
      }
    }
    const key = resolveR2KeyFromValue(env, value);
    if (!key) return null;
    return readKey(env, key);
  }

  const key = resolveR2KeyFromValue(env, value);
  if (!key) return null;
  return readKey(env, key);
}

export function safeFilename(name: string): string {
  return name.replace(/[^\w.-]+/g, '_').slice(-120) || 'file';
}

/** Convenience helper for API responses. */
export function fileRefFromKey(
  env: Env,
  key: string,
  filename?: string,
  mime?: string,
  size = 0,
): FileRef {
  return {
    kind: 'file',
    key,
    filename: filename || key.split('/').pop() || 'file',
    mime: mime || 'application/octet-stream',
    size,
    url: key ? publicAssetUrl(env, key) : undefined,
  };
}

/**
 * Removes in-memory `File` objects so run state can be JSON.stringify'd and
 * persisted. Transient refs keep their metadata but lose their body.
 */
export function stripFilesForStorage(value: unknown, depth = 0): unknown {
  if (depth > 8) return value;
  if (isFileRef(value)) {
    if (!value.file) return value;
    const { file: _file, ...rest } = value;
    return { ...rest, transient: true };
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripFilesForStorage(item, depth + 1));
  }
  if (value && typeof value === 'object') {
    if (typeof File !== 'undefined' && value instanceof File) {
      return {
        kind: 'file',
        filename: value.name,
        mime: value.type || 'application/octet-stream',
        size: value.size,
        transient: true,
      };
    }
    const output: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      output[key] = stripFilesForStorage(item, depth + 1);
    }
    return output;
  }
  return value;
}

/**
 * Keep polled run state under Durable Object RPC limits. Larger transient
 * files are returned as metadata only; users should persist them to R2.
 */
export const MAX_INLINE_CLIENT_BYTES = 256 * 1024;

/**
 * Prepares runtime vars for the client: converts in-memory `File` bodies to
 * data URLs on demand. This is never persisted.
 */
export async function fileRefsForClient(
  value: unknown,
  depth = 0,
): Promise<unknown> {
  if (depth > 8) return value;
  if (isFileRef(value)) {
    if (!value.file) return value;
    const { file: _file, ...rest } = value;
    if (value.file.size > MAX_INLINE_CLIENT_BYTES) {
      return { ...rest, transient: true };
    }
    let dataUrl = value.dataUrl;
    if (!dataUrl) {
      try {
        dataUrl = await fileToDataUrl(value.file);
      } catch {
        dataUrl = undefined;
      }
    }
    return {
      ...rest,
      ...(dataUrl ? { dataUrl } : {}),
      transient: true,
    };
  }
  if (Array.isArray(value)) {
    return Promise.all(
      value.map((item) => fileRefsForClient(item, depth + 1)),
    );
  }
  if (value && typeof value === 'object') {
    const output: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      output[key] = await fileRefsForClient(item, depth + 1);
    }
    return output;
  }
  return value;
}
