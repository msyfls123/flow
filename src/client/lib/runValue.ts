import { isFileRef } from '@/common/model';

const MAX_TREE_DEPTH = 8;

/** Compact one-line rendering used by value rows and log entries. */
export function formatValue(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === undefined) return '—';
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/** Short label for the kind of runtime value. */
export function valueType(value: unknown): string {
  if (isFileRef(value)) return 'file';
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

/** Objects and arrays can be rendered as an expandable JSON tree. */
export function isExpandableValue(value: unknown): boolean {
  if (value === null || typeof value !== 'object' || isFileRef(value)) {
    return false;
  }
  return Array.isArray(value) || Object.keys(value).length > 0;
}

/**
 * Shapes a runtime value for the JSON tree: file payloads are reduced to
 * metadata so a `dataUrl` never gets dumped into the panel, and cycles or
 * very deep values are cut off instead of recursing forever.
 */
export function toTreeValue(
  value: unknown,
  depth = 0,
  seen = new WeakSet<object>(),
): unknown {
  if (isFileRef(value)) {
    return {
      filename: value.filename,
      mime: value.mime,
      size: value.size,
      ...(value.url ? { url: value.url } : {}),
    };
  }
  if (value === null || typeof value !== 'object') {
    return typeof value === 'function' ? String(value) : value;
  }
  if (depth >= MAX_TREE_DEPTH) return '…';
  if (seen.has(value)) return '[Circular]';
  seen.add(value);
  const next = Array.isArray(value)
    ? value.map((item) => toTreeValue(item, depth + 1, seen))
    : Object.fromEntries(
        Object.entries(value).map(([key, item]) => [
          key,
          toTreeValue(item, depth + 1, seen),
        ]),
      );
  seen.delete(value);
  return next;
}

/** Plain text for the clipboard: strings verbatim, everything else as JSON. */
export function stringifyForCopy(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === undefined) return 'undefined';
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}
