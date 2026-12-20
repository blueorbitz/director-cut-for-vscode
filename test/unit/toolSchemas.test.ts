// Every tool schema must be plain enough for every model provider. The AWS Bedrock chat extension gives a node with no
// `type` the type "object", so `{ enum: ['faux', ...] }` became an object that must equal a string, and Kimi K3.1 on
// Bedrock refused the whole request ("invalid_prompt") once such a field sat at the top of a tool (add_scene).
import { describe, expect, it } from 'vitest';
import { registerAllTools } from '../../src/agent/tools';
import type { ToolEnv } from '../../src/agent/tools/env';
import { ToolRegistry } from '../../src/agent/toolRegistry';
import { ROLES } from '../../src/agent/modelPicker';

const ALLOWED_TYPES = new Set(['object', 'array', 'string', 'number', 'integer', 'boolean']);

function problems(node: unknown, at: string, out: string[]): void {
  if (typeof node !== 'object' || node === null) return;
  const s = node as Record<string, unknown>;
  if (typeof s.type !== 'string' || !ALLOWED_TYPES.has(s.type)) out.push(`${at}: needs one plain type`);
  if (Array.isArray(s.enum) && s.type !== 'string') out.push(`${at}: an enum must be type string`);
  for (const k of ['oneOf', 'anyOf', 'allOf']) if (k in s) out.push(`${at}: ${k} is dropped by some providers`);
  if (s.properties && typeof s.properties === 'object') for (const [k, v] of Object.entries(s.properties)) problems(v, `${at}.${k}`, out);
  if (s.items) problems(s.items, `${at}[]`, out);
}

describe('tool schemas', () => {
  it('every node has one plain type and every enum is a string', () => {
    const registry = new ToolRegistry({ jobStatus: async () => 'understanding', redact: (t) => t });
    registerAllTools(registry, {} as ToolEnv);
    const out: string[] = [];
    const seen = new Set<string>();
    for (const role of ROLES) {
      for (const spec of registry.specsFor(role)) {
        if (seen.has(spec.name)) continue;
        seen.add(spec.name);
        problems(spec.inputSchema, spec.name, out);
      }
    }
    expect(seen.size).toBeGreaterThan(10);
    expect(out).toEqual([]);
  });
});
