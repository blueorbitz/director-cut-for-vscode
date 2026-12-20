// A small JSON-schema checker for tool inputs. Supports the subset the tools use:
// type (object, array, string, number, integer, boolean), properties, required,
// additionalProperties:false, items, enum, minimum, maximum, minLength, maxLength, minItems, maxItems.
// Every problem names the field path so the model can fix it.

export type JsonSchema = Record<string, unknown>;

function typeName(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'list';
  return typeof v;
}

function check(schema: JsonSchema, value: unknown, path: string, out: string[]): void {
  const type = schema.type;
  const here = path || 'input';
  if (typeof type === 'string') {
    const ok =
      (type === 'object' && typeName(value) === 'object') ||
      (type === 'array' && Array.isArray(value)) ||
      (type === 'string' && typeof value === 'string') ||
      (type === 'number' && typeof value === 'number' && Number.isFinite(value)) ||
      (type === 'integer' && typeof value === 'number' && Number.isInteger(value)) ||
      (type === 'boolean' && typeof value === 'boolean');
    if (!ok) {
      out.push(`${here}: expected ${type === 'array' ? 'a list' : `a ${type}`}, got ${typeName(value)}`);
      return;
    }
  }
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
    out.push(`${here}: must be one of ${schema.enum.map(String).join(', ')}`);
    return;
  }
  if (typeof value === 'string') {
    if (typeof schema.minLength === 'number' && value.length < schema.minLength) out.push(`${here}: must be at least ${schema.minLength} characters`);
    if (typeof schema.maxLength === 'number' && value.length > schema.maxLength) out.push(`${here}: must be at most ${schema.maxLength} characters`);
  }
  if (typeof value === 'number') {
    if (typeof schema.minimum === 'number' && value < schema.minimum) out.push(`${here}: must be at least ${schema.minimum}`);
    if (typeof schema.maximum === 'number' && value > schema.maximum) out.push(`${here}: must be at most ${schema.maximum}`);
  }
  if (Array.isArray(value)) {
    if (typeof schema.minItems === 'number' && value.length < schema.minItems) out.push(`${here}: needs at least ${schema.minItems} items (got ${value.length})`);
    if (typeof schema.maxItems === 'number' && value.length > schema.maxItems) out.push(`${here}: allows at most ${schema.maxItems} items`);
    const items = schema.items;
    if (items && typeof items === 'object') value.forEach((v, i) => check(items as JsonSchema, v, `${path}[${i}]`, out));
  }
  if (typeName(value) === 'object') {
    const obj = value as Record<string, unknown>;
    const props = (schema.properties ?? {}) as Record<string, JsonSchema>;
    for (const req of Array.isArray(schema.required) ? (schema.required as string[]) : []) {
      if (obj[req] === undefined) out.push(`${path ? `${path}.` : ''}${req}: is required`);
    }
    for (const [k, v] of Object.entries(obj)) {
      const sub = props[k];
      if (sub) check(sub, v, `${path ? `${path}.` : ''}${k}`, out);
      else if (schema.additionalProperties === false) out.push(`${path ? `${path}.` : ''}${k}: is not a known field`);
    }
  }
}

/** Returns a list of readable problems. Empty means the value fits the schema. */
export function validateInput(schema: JsonSchema, value: unknown): string[] {
  const out: string[] = [];
  check(schema, value, '', out);
  return out;
}
