import { describe, expect, it } from 'vitest';
import { createFileRef } from '@/common/model';
import {
  formatValue,
  isExpandableValue,
  stringifyForCopy,
  toTreeValue,
  valueType,
} from './runValue';

describe('isExpandableValue', () => {
  it('accepts arrays and non-empty objects', () => {
    expect(isExpandableValue([1, 2])).toBe(true);
    expect(isExpandableValue({ a: 1 })).toBe(true);
    expect(isExpandableValue([])).toBe(true);
  });

  it('rejects primitives, empty objects and file refs', () => {
    expect(isExpandableValue(null)).toBe(false);
    expect(isExpandableValue(undefined)).toBe(false);
    expect(isExpandableValue('text')).toBe(false);
    expect(isExpandableValue(42)).toBe(false);
    expect(isExpandableValue({})).toBe(false);
    expect(
      isExpandableValue(
        createFileRef({
          filename: 'a.txt',
          mime: 'text/plain',
          dataUrl: 'data:text/plain;base64,AA',
        }),
      ),
    ).toBe(false);
  });
});

describe('toTreeValue', () => {
  it('keeps primitives and nested structures', () => {
    expect(toTreeValue('hi')).toBe('hi');
    expect(toTreeValue(null)).toBeNull();
    expect(toTreeValue({ a: [1, { b: true }] })).toEqual({
      a: [1, { b: true }],
    });
  });

  it('reduces file refs to metadata without the inline payload', () => {
    const file = createFileRef({
      filename: 'report.pdf',
      mime: 'application/pdf',
      size: 2048,
      dataUrl: 'data:application/pdf;base64,AAAA',
      url: 'https://example.com/report.pdf',
    });
    expect(toTreeValue({ file })).toEqual({
      file: {
        filename: 'report.pdf',
        mime: 'application/pdf',
        size: 2048,
        url: 'https://example.com/report.pdf',
      },
    });
  });

  it('marks circular references', () => {
    const value: Record<string, unknown> = { name: 'root' };
    value.self = value;
    expect(toTreeValue(value)).toEqual({
      name: 'root',
      self: '[Circular]',
    });
  });

  it('stops at the maximum depth', () => {
    let value: Record<string, unknown> = { leaf: 'end' };
    for (let index = 0; index < 12; index += 1) {
      value = { next: value };
    }
    let cursor: unknown = toTreeValue(value);
    for (let index = 0; index < 7; index += 1) {
      cursor = (cursor as Record<string, unknown>).next;
    }
    expect((cursor as Record<string, unknown>).next).toBe('…');
  });
});

describe('stringifyForCopy', () => {
  it('returns strings verbatim', () => {
    expect(stringifyForCopy('a\nb')).toBe('a\nb');
  });

  it('pretty prints objects', () => {
    expect(stringifyForCopy({ a: 1 })).toBe('{\n  "a": 1\n}');
  });

  it('handles undefined', () => {
    expect(stringifyForCopy(undefined)).toBe('undefined');
  });
});

describe('formatValue', () => {
  it('renders strings and compact JSON', () => {
    expect(formatValue('text')).toBe('text');
    expect(formatValue({ a: 1, b: [true] })).toBe('{"a":1,"b":[true]}');
  });

  it('renders undefined as a dash', () => {
    expect(formatValue(undefined)).toBe('—');
  });
});

describe('valueType', () => {
  it('labels common runtime values', () => {
    expect(valueType(null)).toBe('null');
    expect(valueType([1])).toBe('array');
    expect(valueType({ a: 1 })).toBe('object');
    expect(valueType(3)).toBe('number');
    expect(valueType('x')).toBe('string');
  });

  it('labels file refs', () => {
    expect(
      valueType(
        createFileRef({
          filename: 'a.png',
          mime: 'image/png',
          url: 'https://example.com/a.png',
        }),
      ),
    ).toBe('file');
  });
});
