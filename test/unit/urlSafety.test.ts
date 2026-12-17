import { describe, expect, it } from 'vitest';
import { classifyUrl, hostOf, requiresConfirmation } from '../../src/core/urlSafety';

describe('hostOf', () => {
  it.each([
    ['http://Example.com:8080/x', 'example.com'],
    ['example.com/path', 'example.com'],
    ['http://[::1]:3000/', '::1'],
    ['https://user:pw@host.dev/', 'host.dev'],
    ['http://example.com./', 'example.com'],
    ['', '']
  ])('%s -> %s', (url, host) => expect(hostOf(url)).toBe(host));
});

describe('classifyUrl', () => {
  it.each([
    'http://localhost:3000',
    'http://127.0.0.1',
    'http://127.8.9.10:81/a',
    'http://[::1]:5173',
    'http://app.localhost',
    'http://[::ffff:127.0.0.1]/'
  ])('treats %s as local', (u) => {
    const c = classifyUrl(u);
    expect(c.kind).toBe('local');
    expect(c.needsConfirmation).toBe(false);
  });

  it.each(['http://192.168.1.5', 'http://10.0.0.2:8080', 'http://172.16.0.1', 'http://169.254.169.254/latest/meta-data', 'http://printer.local', 'http://[fd00::1]/'])(
    'treats %s as private and asks',
    (u) => {
      const c = classifyUrl(u);
      expect(c.kind).toBe('private');
      expect(c.needsConfirmation).toBe(true);
    }
  );

  it.each([
    'https://example.com',
    'http://localhost.evil.com',
    'http://127.0.0.1.evil.com',
    'http://evil.com@localhost.evil.com/',
    'http://172.32.0.1',
    'http://8.8.8.8'
  ])('treats lookalike or public %s as public', (u) => {
    expect(classifyUrl(u).kind).toBe('public');
    expect(requiresConfirmation(u)).toBe(true);
  });

  it('does not treat userinfo trick as local', () => {
    expect(classifyUrl('http://localhost@evil.com/').kind).toBe('public');
  });

  it('accepts the user\u2019s own hosts', () => {
    expect(classifyUrl('https://staging.shop.dev/x', ['staging.shop.dev']).kind).toBe('own');
    expect(requiresConfirmation('https://staging.shop.dev/x', ['staging.shop.dev'])).toBe(false);
    expect(requiresConfirmation('https://other.shop.dev/x', ['staging.shop.dev'])).toBe(true);
  });

  it.each(['file:///etc/passwd', 'javascript:alert(1)', 'ftp://host/x', 'data:text/html,hi'])('rejects %s as unsupported', (u) => {
    expect(classifyUrl(u).kind).toBe('unsupported');
    expect(classifyUrl(u).needsConfirmation).toBe(true);
  });

  it('treats empty and junk as invalid', () => {
    expect(classifyUrl('').kind).toBe('invalid');
    expect(classifyUrl('http://').kind).toBe('invalid');
  });
});

describe('own hosts match scheme and port (A-26)', () => {
  it('a bare own host does not authorise another port or another scheme-port pair', () => {
    expect(classifyUrl('http://app.example.com:6379/', ['https://app.example.com']).kind).toBe('public');
    expect(classifyUrl('https://app.example.com/', ['https://app.example.com']).kind).toBe('own');
    expect(classifyUrl('http://app.example.com/', ['https://app.example.com']).kind).toBe('public');
    expect(classifyUrl('https://app.example.com:8443/', ['app.example.com:8443']).kind).toBe('own');
    expect(classifyUrl('https://app.example.com/', ['app.example.com']).kind).toBe('own');
    expect(classifyUrl('https://app.example.com:6379/', ['app.example.com']).kind).toBe('public');
  });
});