import { describe, expect, it } from 'vitest';
import { containsSecret, harvestEnvSecrets, redact, redactDeep, Redactor, REDACTED } from '../../src/core/redact';

const SECRETS: Array<[string, string]> = [
  ['github token', 'token ghp_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'],
  ['openai key', 'use sk-proj1234567890abcdefXYZ now'],
  ['aws access key id', 'id AKIAIOSFODNN7EXAMPLE end'],
  ['google key', 'key AIzaSyA1234567890abcdefghijklmnopqrstuv end'],
  ['slack token', 'xoxb-' + '123456789012-abcdefABCDEF1234'],
  ['jwt', 'jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk'],
  ['auth header', 'Authorization: Bearer abc.def.ghi123456'],
  ['bearer', 'curl -H "Bearer abcdefgh12345678" x'],
  ['password assignment', 'password=hunter2xyz'],
  ['json api key', '{"api_key": "abcd1234efgh5678"}'],
  ['env style', 'AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY'],
  [
    'private key',
    '-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA7bq98\nabcdef\n-----END RSA PRIVATE KEY-----'
  ]
];

const SECRET_VALUES = [
  'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8',
  'sk-proj1234567890abcdefXYZ',
  'AKIAIOSFODNN7EXAMPLE',
  'AIzaSyA1234567890abcdefghijklmnopqrstuv',
  'xoxb-' + '123456789012-abcdefABCDEF1234',
  'dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk',
  'abc.def.ghi123456',
  'abcdefgh12345678',
  'hunter2xyz',
  'abcd1234efgh5678',
  'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
  'MIIEowIBAAKCAQEA7bq98'
];

const NORMAL = [
  'Click the Pay button and the order tracking page opens.',
  'The session starts when you log in.',
  'npm run dev starts the app on port 3000.',
  'Enter your card number, then press Pay.',
  'The token bucket limits requests per second.',
  'Use the password field to sign in.'
];

describe('redact', () => {
  it.each(SECRETS)('masks %s', (_name, text) => {
    const out = redact(text);
    expect(out).toContain(REDACTED);
    for (const v of SECRET_VALUES) expect(out).not.toContain(v);
  });

  it.each(NORMAL)('leaves normal text alone: %s', (text) => {
    expect(redact(text)).toBe(text);
  });

  it('is idempotent', () => {
    const once = redact('password=hunter2xyz and Bearer abcdefgh12345678');
    expect(redact(once)).toBe(once);
  });

  it('masks literal secrets anywhere', () => {
    expect(redact('the value is s3cr3t-value here', ['s3cr3t-value'])).toBe(`the value is ${REDACTED} here`);
  });

  it('ignores very short literals', () => {
    expect(redact('abc abc', ['abc'])).toBe('abc abc');
  });
});

describe('redactDeep', () => {
  it('masks secret keys and nested strings, leaving the input untouched', () => {
    const input = { name: 'x', password: 'p', nested: { token: 't', list: ['ok', 'password=hunter2xyz'] }, empty: { token: '' } };
    const out = redactDeep(input);
    expect(out.password).toBe(REDACTED);
    expect(out.nested.token).toBe(REDACTED);
    expect(out.nested.list[1]).not.toContain('hunter2xyz');
    expect(out.empty.token).toBe('');
    expect(input.password).toBe('p');
  });
});

describe('env harvesting', () => {
  it('collects long non-trivial values only', () => {
    const env = ['# comment', 'API_URL=http://localhost:3000', 'DEBUG=true', 'PORT=3000', 'KEY="abcdef123456"', "export TOKEN='zzzzzz999999'", 'SHORT=abc'].join('\n');
    expect(harvestEnvSecrets(env).sort()).toEqual(['abcdef123456', 'zzzzzz999999']);
  });
  it('Redactor applies harvested values', () => {
    const r = new Redactor();
    r.addLiterals(harvestEnvSecrets('KEY=abcdef123456'));
    expect(r.redact('see abcdef123456')).toBe(`see ${REDACTED}`);
    expect(r.contains('see abcdef123456')).toBe(true);
    expect(containsSecret('plain text')).toBe(false);
  });
});
