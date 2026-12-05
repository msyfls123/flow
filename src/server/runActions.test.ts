import { describe, expect, it } from 'vitest';
import { builtinActions } from '@/common/actions';
import {
  CLOUD_PASSTHROUGH_ACTIONS,
  cloudActionTypes,
  createCloudActionRegistry,
  describeEmailError,
  isPrivateHost,
  matchesAllowedHost,
  resolveEmailRouting,
  resolveRecipient,
} from './runActions';

describe('email routing', () => {
  it('parses the recipient allowlist and defaults the sender', () => {
    const routing = resolveEmailRouting({
      EMAIL_ALLOWED_RECIPIENTS: 'A@x.com, b@y.com;c@z.com',
    } as unknown as Env);
    expect(routing.from).toBe('flow@ebichu.cc');
    expect(routing.allowedRecipients).toEqual([
      'a@x.com',
      'b@y.com',
      'c@z.com',
    ]);
  });

  it('redirects unlisted recipients to the first allowed address', () => {
    expect(resolveRecipient('team@example.com', ['ops@x.com'])).toEqual({
      to: 'ops@x.com',
      redirectedFrom: 'team@example.com',
    });
    expect(resolveRecipient('OPS@x.com', ['ops@x.com'])).toEqual({
      to: 'OPS@x.com',
    });
    expect(resolveRecipient('', ['ops@x.com'])).toEqual({
      to: 'ops@x.com',
      redirectedFrom: undefined,
    });
  });

  it('keeps the requested recipient when no allowlist exists', () => {
    expect(resolveRecipient('team@example.com', [])).toEqual({
      to: 'team@example.com',
    });
    expect(resolveRecipient('   ', [])).toBeNull();
  });

  it('turns sender-domain errors into actionable messages', () => {
    const error = Object.assign(
      new Error('could not find domain config of sending domain'),
      { code: 'E_SENDER_DOMAIN_NOT_CONFIGURED' },
    );
    const message = describeEmailError(error, 'flow@ebichu.cc');
    expect(message).toContain('flow@ebichu.cc');
    expect(message).toContain('E_SENDER_DOMAIN_NOT_CONFIGURED');
    expect(message).toContain('Email Sending');
  });
});

describe('http request guards', () => {
  it('blocks localhost, private ranges and metadata endpoints', () => {
    expect(isPrivateHost('localhost')).toBe(true);
    expect(isPrivateHost('app.localhost')).toBe(true);
    expect(isPrivateHost('127.0.0.1')).toBe(true);
    expect(isPrivateHost('0.0.0.0')).toBe(true);
    expect(isPrivateHost('10.0.0.5')).toBe(true);
    expect(isPrivateHost('172.16.0.1')).toBe(true);
    expect(isPrivateHost('172.31.255.1')).toBe(true);
    expect(isPrivateHost('192.168.1.1')).toBe(true);
    expect(isPrivateHost('169.254.169.254')).toBe(true);
    expect(isPrivateHost('::1')).toBe(true);
    expect(isPrivateHost('fd00::1')).toBe(true);
  });

  it('allows public hosts', () => {
    expect(isPrivateHost('example.com')).toBe(false);
    expect(isPrivateHost('api.example.com')).toBe(false);
    expect(isPrivateHost('172.32.0.1')).toBe(false);
    expect(isPrivateHost('8.8.8.8')).toBe(false);
  });

  it('matches exact and wildcard allowlist rules', () => {
    expect(matchesAllowedHost('api.example.com', 'api.example.com')).toBe(true);
    expect(matchesAllowedHost('API.example.com', 'api.example.com')).toBe(true);
    expect(matchesAllowedHost('api.example.com', '*.example.com')).toBe(true);
    expect(matchesAllowedHost('example.com', '*.example.com')).toBe(true);
    expect(matchesAllowedHost('evil-example.com', '*.example.com')).toBe(false);
    expect(matchesAllowedHost('other.test', 'api.example.com')).toBe(false);
  });
});

describe('cloud action coverage', () => {
  it('maps every built-in action exactly once', () => {
    const builtinTypes = new Set(
      builtinActions.map((definition) => definition.type),
    );
    for (const definition of builtinActions) {
      const covered =
        cloudActionTypes.includes(definition.type) ||
        definition.sync ||
        CLOUD_PASSTHROUGH_ACTIONS.has(definition.type);
      expect(covered, definition.type).toBe(true);
    }
    for (const type of cloudActionTypes) {
      expect(builtinTypes.has(type), type).toBe(true);
    }
  });
});

describe('ai.classify cloud implementation', () => {
  const meta = { runId: 'run', flowId: 'flow', nodeId: 'node' };
  const context = {
    config: { input: 'great product', labels: ['positive', 'negative'] },
    vars: {},
    meta: { ...meta, stepId: 'step' },
    signal: new AbortController().signal,
  };

  it('parses a label from the model response', async () => {
    const env = {
      AI: {
        run: async () => '```json\n{"label":"positive","score":0.93}\n```',
      },
    } as unknown as Env;
    const registry = createCloudActionRegistry(env, meta);
    const result = await registry
      .get('ai.classify')!
      .execute(context as never);
    expect(result.value).toMatchObject({ label: 'positive', score: 0.93 });
  });

  it('falls back to the demo implementation without AI', async () => {
    const registry = createCloudActionRegistry({} as Env, meta);
    const result = await registry
      .get('ai.classify')!
      .execute(context as never);
    expect(result.value).toMatchObject({ label: 'positive' });
  });
});
