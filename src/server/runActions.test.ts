import { describe, expect, it } from 'vitest';
import {
  describeEmailError,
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
