import { describe, expect, it } from 'vitest';
import {
  evaluateCondition,
  evaluateExpression,
  getPath,
  setPath,
  validateExpression,
} from './index';

const scope = {
  vars: {
    score: 0.9,
    draft: 'hello world',
    flag: true,
    nested: { items: [{ id: 7, name: 'first' }] },
    codes: { vip: 'A', basic: 'B' },
    code: 'basic',
    'n_c811d9ea-9599-4277-b016-fc5668493d51': 'node-output',
  },
  meta: { step: 2 },
};

describe('expression engine', () => {
  it('evaluates comparisons and boolean operators', () => {
    expect(evaluateCondition('vars.score >= 0.8', scope)).toBe(true);
    expect(
      evaluateCondition(
        'vars.score >= 0.8 and $length(vars.draft) > 3',
        scope,
      ),
    ).toBe(true);
    expect(evaluateCondition('vars.flag and not vars.missing', scope)).toBe(
      true,
    );
    expect(evaluateCondition('vars.flag == false', scope)).toBe(false);
  });

  it('supports bracket access for keys with hyphens', () => {
    const key = 'n_c811d9ea-9599-4277-b016-fc5668493d51';
    expect(evaluateExpression(`vars["${key}"]`, scope)).toBe('node-output');
    expect(evaluateCondition(`vars["${key}"] == "node-output"`, scope)).toBe(
      true,
    );
  });

  it('supports paths, arrays and functions', () => {
    expect(evaluateExpression('vars.nested.items[0].name', scope)).toBe(
      'first',
    );
    expect(evaluateExpression('$uppercase(vars.draft)', scope)).toBe(
      'HELLO WORLD',
    );
    expect(evaluateExpression('$sum([1, 2, 3])', scope)).toBe(6);
    expect(evaluateExpression('$max([4, 9, 2])', scope)).toBe(9);
    expect(
      evaluateExpression('$lookup(vars.codes, $string(vars.code))', scope),
    ).toBe('B');
    expect(evaluateExpression('$lookup(vars.codes, "missing")', scope)).toBe(
      undefined,
    );
    expect(evaluateExpression('$lookup(null, "x")', scope)).toBe(undefined);
    expect(evaluateExpression('$lookup(vars.codes, null)', scope)).toBe(
      undefined,
    );
  });

  it('rejects invalid expressions', () => {
    expect(validateExpression('vars.score >').ok).toBe(false);
    expect(validateExpression('unknown.value').ok).toBe(false);
    expect(validateExpression('').ok).toBe(false);
    expect(evaluateCondition('vars.score >', scope)).toBe(false);
  });

  it('reads and immutably writes dot paths', () => {
    expect(getPath(scope.vars, 'nested.items[0].id')).toBe(7);

    const next = setPath(scope.vars, 'nested.items[0].id', 42);
    expect(getPath(next, 'nested.items[0].id')).toBe(42);
    expect(getPath(scope.vars, 'nested.items[0].id')).toBe(7);

    const added = setPath(scope.vars, 'result.text', 'ok');
    expect(getPath(added, 'result.text')).toBe('ok');
  });
});
