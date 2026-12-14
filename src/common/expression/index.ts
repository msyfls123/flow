/**
 * A small, synchronous JSONata-compatible expression engine.
 *
 * XState guards must be synchronous, while JSONata's own evaluator is async, so
 * flow ships a restricted grammar instead. Supported syntax:
 *
 *   paths        vars.score, event.payload.items[0].id
 *   literals     true, false, null, numbers, 'strings'
 *   comparison   == = != < <= > >=
 *   logic        and, or, not, !
 *   arithmetic   + - * / %
 *   groups       ( ... )
 *   arrays       [1, 2, 3]
 *   functions    $exists $length $count $uppercase $lowercase $trim
 *                $contains $lookup $number $string $boolean $not $sum $max $min
 */

export interface ExpressionScope {
  vars: Record<string, unknown>;
  meta: Record<string, unknown>;
  event?: Record<string, unknown>;
  /** Available when evaluating an invoke step's `valueFrom`. */
  output?: unknown;
}

export class ExpressionError extends Error {
  constructor(
    message: string,
    readonly position = 0,
  ) {
    super(message);
    this.name = 'ExpressionError';
  }
}

type TokenType =
  | 'number'
  | 'string'
  | 'identifier'
  | 'operator'
  | 'punct'
  | 'eof';

interface Token {
  type: TokenType;
  value: string;
  position: number;
}

const OPERATORS = ['==', '!=', '<=', '>=', '=', '<', '>', '+', '-', '*', '/', '%', '!'];
const KEYWORDS = new Set(['and', 'or', 'not', 'true', 'false', 'null']);

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let index = 0;

  while (index < source.length) {
    const char = source[index];

    if (/\s/.test(char)) {
      index += 1;
      continue;
    }

    if (char === undefined) break;

    if (char === '"' || char === "'") {
      const quote = char;
      const start = index;
      index += 1;
      let value = '';
      let closed = false;
      while (index < source.length) {
        const current = source[index];
        if (current === '\\') {
          const next = source[index + 1];
          if (next === undefined) break;
          value +=
            next === 'n' ? '\n' : next === 't' ? '\t' : next === 'r' ? '\r' : next;
          index += 2;
          continue;
        }
        if (current === quote) {
          closed = true;
          index += 1;
          break;
        }
        value += current;
        index += 1;
      }
      if (!closed) {
        throw new ExpressionError('字符串缺少结束引号', start);
      }
      tokens.push({ type: 'string', value, position: start });
      continue;
    }

    if (/[0-9]/.test(char) || (char === '.' && /[0-9]/.test(source[index + 1] ?? ''))) {
      const start = index;
      while (/[0-9]/.test(source[index] ?? '')) index += 1;
      if (source[index] === '.') {
        index += 1;
        while (/[0-9]/.test(source[index] ?? '')) index += 1;
      }
      tokens.push({
        type: 'number',
        value: source.slice(start, index),
        position: start,
      });
      continue;
    }

    if (/[A-Za-z_$]/.test(char)) {
      const start = index;
      while (/[A-Za-z0-9_$]/.test(source[index] ?? '')) index += 1;
      const value = source.slice(start, index);
      tokens.push({
        type: KEYWORDS.has(value) ? 'operator' : 'identifier',
        value,
        position: start,
      });
      continue;
    }

    const operator = OPERATORS.find((item) => source.startsWith(item, index));
    if (operator) {
      tokens.push({ type: 'operator', value: operator, position: index });
      index += operator.length;
      continue;
    }

    if ('()[].,'.includes(char)) {
      tokens.push({ type: 'punct', value: char, position: index });
      index += 1;
      continue;
    }

    throw new ExpressionError(`无法识别的字符 "${char}"`, index);
  }

  tokens.push({ type: 'eof', value: '', position: source.length });
  return tokens;
}

class Parser {
  private index = 0;

  constructor(private readonly tokens: Token[]) {}

  parse(): unknown {
    if (this.peek().type === 'eof') {
      throw new ExpressionError('表达式为空', 0);
    }
    const node = this.parseOr();
    if (this.peek().type !== 'eof') {
      throw new ExpressionError(
        `多余的内容 "${this.peek().value}"`,
        this.peek().position,
      );
    }
    return node;
  }

  private peek(): Token {
    return this.tokens[this.index]!;
  }

  private next(): Token {
    const token = this.tokens[this.index]!;
    this.index += 1;
    return token;
  }

  private match(value: string): boolean {
    if (this.peek().value === value) {
      this.index += 1;
      return true;
    }
    return false;
  }

  private expect(value: string): Token {
    const token = this.peek();
    if (token.value !== value) {
      throw new ExpressionError(`期望 "${value}"，实际是 "${token.value}"`, token.position);
    }
    return this.next();
  }

  private parseOr(): unknown {
    let left = this.parseAnd();
    while (this.peek().type === 'operator' && this.peek().value === 'or') {
      this.next();
      const right = this.parseAnd();
      const lhs = left;
      left = {
        kind: 'binary',
        op: 'or',
        left: lhs,
        right,
      };
    }
    return left;
  }

  private parseAnd(): unknown {
    let left = this.parseEquality();
    while (this.peek().type === 'operator' && this.peek().value === 'and') {
      this.next();
      const right = this.parseEquality();
      const lhs = left;
      left = {
        kind: 'binary',
        op: 'and',
        left: lhs,
        right,
      };
    }
    return left;
  }

  private parseEquality(): unknown {
    let left = this.parseComparison();
    while (
      this.peek().type === 'operator' &&
      ['==', '=', '!='].includes(this.peek().value)
    ) {
      const op = this.next().value;
      const right = this.parseComparison();
      const lhs = left;
      left = { kind: 'binary', op, left: lhs, right };
    }
    return left;
  }

  private parseComparison(): unknown {
    let left = this.parseAdditive();
    while (
      this.peek().type === 'operator' &&
      ['<', '<=', '>', '>='].includes(this.peek().value)
    ) {
      const op = this.next().value;
      const right = this.parseAdditive();
      const lhs = left;
      left = { kind: 'binary', op, left: lhs, right };
    }
    return left;
  }

  private parseAdditive(): unknown {
    let left = this.parseMultiplicative();
    while (
      this.peek().type === 'operator' &&
      ['+', '-'].includes(this.peek().value)
    ) {
      const op = this.next().value;
      const right = this.parseMultiplicative();
      const lhs = left;
      left = { kind: 'binary', op, left: lhs, right };
    }
    return left;
  }

  private parseMultiplicative(): unknown {
    let left = this.parseUnary();
    while (
      this.peek().type === 'operator' &&
      ['*', '/', '%'].includes(this.peek().value)
    ) {
      const op = this.next().value;
      const right = this.parseUnary();
      const lhs = left;
      left = { kind: 'binary', op, left: lhs, right };
    }
    return left;
  }

  private parseUnary(): unknown {
    const token = this.peek();
    if (token.type === 'operator' && (token.value === 'not' || token.value === '!')) {
      this.next();
      return { kind: 'unary', op: 'not', argument: this.parseUnary() };
    }
    if (token.type === 'operator' && token.value === '-') {
      this.next();
      return { kind: 'unary', op: '-', argument: this.parseUnary() };
    }
    return this.parsePrimary();
  }

  private parsePrimary(): unknown {
    const token = this.peek();

    if (token.type === 'number') {
      this.next();
      return { kind: 'literal', value: Number(token.value) };
    }

    if (token.type === 'string') {
      this.next();
      return { kind: 'literal', value: token.value };
    }

    if (token.type === 'operator') {
      if (token.value === 'true' || token.value === 'false') {
        this.next();
        return { kind: 'literal', value: token.value === 'true' };
      }
      if (token.value === 'null') {
        this.next();
        return { kind: 'literal', value: null };
      }
    }

    if (token.type === 'punct' && token.value === '(') {
      this.next();
      const node = this.parseOr();
      this.expect(')');
      return node;
    }

    if (token.type === 'punct' && token.value === '[') {
      this.next();
      const items: unknown[] = [];
      if (!this.match(']')) {
        do {
          items.push(this.parseOr());
        } while (this.match(','));
        this.expect(']');
      }
      return { kind: 'array', items };
    }

    if (token.type === 'identifier') {
      this.next();
      if (this.peek().type === 'punct' && this.peek().value === '(') {
        if (!token.value.startsWith('$')) {
          throw new ExpressionError(
            `未知函数 "${token.value}"，函数名必须以 $ 开头`,
            token.position,
          );
        }
        this.next();
        const args: unknown[] = [];
        if (!this.match(')')) {
          do {
            args.push(this.parseOr());
          } while (this.match(','));
          this.expect(')');
        }
        return { kind: 'call', name: token.value, args };
      }
      if (!['vars', 'meta', 'event', 'output'].includes(token.value)) {
        throw new ExpressionError(`未知变量 "${token.value}"`, token.position);
      }
      return { kind: 'path', root: token.value, segments: this.parseSegments() };
    }

    throw new ExpressionError(`无法解析 "${token.value || '表达式结尾'}"`, token.position);
  }

  private parseSegments(): Array<string | AstNode> {
    const segments: Array<string | AstNode> = [];
    for (;;) {
      if (this.match('.')) {
        const token = this.next();
        if (token.type !== 'identifier') {
          throw new ExpressionError('路径属性名缺失', token.position);
        }
        segments.push(token.value);
        continue;
      }
      if (this.match('[')) {
        const node = this.parseOr();
        this.expect(']');
        segments.push(node as AstNode);
        continue;
      }
      return segments;
    }
  }
}

type AstNode =
  | { kind: 'literal'; value: unknown }
  | { kind: 'array'; items: AstNode[] }
  | { kind: 'path'; root: string; segments: Array<string | AstNode> }
  | { kind: 'call'; name: string; args: AstNode[] }
  | { kind: 'unary'; op: 'not' | '-'; argument: AstNode }
  | { kind: 'binary'; op: string; left: AstNode; right: AstNode };

const cache = new Map<string, AstNode>();

function parse(source: string): AstNode {
  const trimmed = source.trim();
  const cached = cache.get(trimmed);
  if (cached) return cached;
  const ast = new Parser(tokenize(trimmed)).parse() as AstNode;
  cache.set(trimmed, ast);
  return ast;
}

function readSegment(
  value: unknown,
  segment: string | AstNode,
  scope: ExpressionScope,
): unknown {
  if (value == null) return undefined;
  if (typeof segment === 'string') {
    return (value as Record<string, unknown>)[segment];
  }
  const key = evaluateNode(segment, scope);
  if (Array.isArray(value)) {
    return value[Number(key)];
  }
  return (value as Record<string, unknown>)[String(key)];
}

function toBoolean(value: unknown): boolean {
  return Boolean(value);
}

function toNumber(value: unknown): number {
  return typeof value === 'number' ? value : Number(value);
}

function callFunction(
  name: string,
  args: unknown[],
  scope: ExpressionScope,
): unknown {
  switch (name) {
    case '$exists':
      return args[0] !== undefined && args[0] !== null;
    case '$length':
      return typeof args[0] === 'string' || Array.isArray(args[0])
        ? (args[0] as string | unknown[]).length
        : 0;
    case '$count':
      return Array.isArray(args[0]) ? args[0].length : 0;
    case '$uppercase':
      return String(args[0] ?? '').toUpperCase();
    case '$lowercase':
      return String(args[0] ?? '').toLowerCase();
    case '$trim':
      return String(args[0] ?? '').trim();
    case '$contains':
      return String(args[0] ?? '').includes(String(args[1] ?? ''));
    case '$lookup': {
      const target = args[0];
      const key = args[1];
      if (
        target === null ||
        typeof target !== 'object' ||
        key === null ||
        key === undefined
      ) {
        return undefined;
      }
      return (target as Record<string, unknown>)[String(key)];
    }
    case '$number':
      return toNumber(args[0]);
    case '$string':
      return args[0] == null ? '' : String(args[0]);
    case '$boolean':
      return toBoolean(args[0]);
    case '$not':
      return !toBoolean(args[0]);
    case '$sum':
      return Array.isArray(args[0])
        ? args[0].reduce<number>((total, item) => total + toNumber(item), 0)
        : 0;
    case '$max':
      return Array.isArray(args[0]) && args[0].length > 0
        ? Math.max(...args[0].map(toNumber))
        : undefined;
    case '$min':
      return Array.isArray(args[0]) && args[0].length > 0
        ? Math.min(...args[0].map(toNumber))
        : undefined;
    default:
      throw new ExpressionError(`不支持的函数 "${name}"`);
  }
}

function evaluateNode(node: AstNode, scope: ExpressionScope): unknown {
  switch (node.kind) {
    case 'literal':
      return node.value;
    case 'array':
      return node.items.map((item) => evaluateNode(item, scope));
    case 'path': {
      let value: unknown;
      if (node.root === 'vars') value = scope.vars;
      else if (node.root === 'meta') value = scope.meta;
      else if (node.root === 'event') value = scope.event;
      else if (node.root === 'output') value = scope.output;
      else throw new ExpressionError(`未知变量 "${node.root}"`);

      for (const segment of node.segments) {
        value = readSegment(value, segment, scope);
      }
      return value;
    }
    case 'call':
      return callFunction(
        node.name,
        node.args.map((arg) => evaluateNode(arg, scope)),
        scope,
      );
    case 'unary': {
      const value = evaluateNode(node.argument, scope);
      return node.op === 'not' ? !toBoolean(value) : -toNumber(value);
    }
    case 'binary': {
      if (node.op === 'and') {
        return toBoolean(evaluateNode(node.left, scope))
          ? toBoolean(evaluateNode(node.right, scope))
          : false;
      }
      if (node.op === 'or') {
        return toBoolean(evaluateNode(node.left, scope))
          ? true
          : toBoolean(evaluateNode(node.right, scope));
      }
      const left = evaluateNode(node.left, scope);
      const right = evaluateNode(node.right, scope);
      switch (node.op) {
        case '==':
        case '=':
          return left === right;
        case '!=':
          return left !== right;
        case '<':
          return (left as number) < (right as number);
        case '<=':
          return (left as number) <= (right as number);
        case '>':
          return (left as number) > (right as number);
        case '>=':
          return (left as number) >= (right as number);
        case '+':
          if (typeof left === 'string' || typeof right === 'string') {
            return `${left ?? ''}${right ?? ''}`;
          }
          return toNumber(left) + toNumber(right);
        case '-':
          return toNumber(left) - toNumber(right);
        case '*':
          return toNumber(left) * toNumber(right);
        case '/':
          return toNumber(left) / toNumber(right);
        case '%':
          return toNumber(left) % toNumber(right);
        default:
          throw new ExpressionError(`不支持的运算符 "${node.op}"`);
      }
    }
    default:
      throw new ExpressionError('无法求值表达式');
  }
}

export function evaluateExpression(
  source: string,
  scope: ExpressionScope,
): unknown {
  return evaluateNode(parse(source), scope);
}

export function evaluateCondition(
  source: string,
  scope: ExpressionScope,
): boolean {
  try {
    return toBoolean(evaluateExpression(source, scope));
  } catch {
    return false;
  }
}

export interface ExpressionValidation {
  ok: boolean;
  message?: string;
}

export function validateExpression(source: string): ExpressionValidation {
  const trimmed = source.trim();
  if (!trimmed) return { ok: false, message: '表达式不能为空' };
  try {
    parse(trimmed);
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : '表达式无法解析',
    };
  }
}

/**
 * Accepts both raw expressions (`vars.x`) and template-wrapped ones
 * (`{{ vars.x }}`) used across the action editor.
 */
export function normalizeExpression(source: string): string {
  const trimmed = source.trim();
  const wrapped = /^\{\{\s*([\s\S]+?)\s*\}\}$/.exec(trimmed);
  return wrapped ? (wrapped[1] ?? '').trim() : trimmed;
}

function parsePath(path: string): Array<string | number> {
  const segments: Array<string | number> = [];
  const pattern = /([^.[\]]+)|\[(\d+)\]/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(path)) !== null) {
    if (match[1] !== undefined) {
      segments.push(match[1]);
    } else if (match[2] !== undefined) {
      segments.push(Number(match[2]));
    }
  }
  return segments;
}

function cloneContainer(value: unknown): Record<string, unknown> | unknown[] {
  if (Array.isArray(value)) return [...value];
  if (value && typeof value === 'object') {
    return { ...(value as Record<string, unknown>) };
  }
  return {};
}

/** Immutably writes `value` at `path` (`result.text`, `items[0].id`). */
export function setPath(
  source: Record<string, unknown>,
  path: string,
  value: unknown,
): Record<string, unknown> {
  const segments = parsePath(path);
  if (segments.length === 0) return source;

  const write = (
    container: unknown,
    index: number,
  ): Record<string, unknown> | unknown[] => {
    const clone = cloneContainer(container);
    const segment = segments[index]!;
    if (index === segments.length - 1) {
      (clone as Record<string | number, unknown>)[segment] = value;
      return clone;
    }
    const next = (clone as Record<string | number, unknown>)[segment];
    (clone as Record<string | number, unknown>)[segment] = write(
      next,
      index + 1,
    );
    return clone;
  };

  return write(source, 0) as Record<string, unknown>;
}

const SAFE_REFERENCE_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Builds a `vars` reference that stays valid for ids containing hyphens, e.g.
 * `vars.flag` vs `vars["n_1234-abcd"]`.
 */
export function varsReference(key: string): string {
  return SAFE_REFERENCE_KEY.test(key)
    ? `vars.${key}`
    : `vars[${JSON.stringify(key)}]`;
}

export function getPath(
  source: Record<string, unknown>,
  path: string,
): unknown {
  let current: unknown = source;
  for (const segment of parsePath(path)) {
    if (current == null) return undefined;
    current = (current as Record<string | number, unknown>)[segment];
  }
  return current;
}
