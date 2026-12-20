// Some models (or providers) write a tool call as plain text, for example
// {"name":"write_scene","arguments":{...}}, instead of sending a real tool call. The runner then saw "no tool call"
// and stopped. This reads such text. A complete call is run as if the model had sent it; a call that was cut off
// (the answer hit the output limit) is reported so the runner can ask again with a clear note. Pure.
import { firstJsonObject } from '../core/criticAnswer';

export interface TextCall {
  name: string;
  input: Record<string, unknown>;
}

export interface TextCallScan {
  calls: TextCall[];
  /** Name of a known tool whose call started in the text but never closed. */
  cutOff?: string;
}

const ARG_KEYS = ['arguments', 'input', 'parameters', 'args'] as const;

function asCall(o: unknown, names: ReadonlySet<string>): TextCall | undefined {
  if (typeof o !== 'object' || o === null || Array.isArray(o)) return undefined;
  const r = o as Record<string, unknown>;
  // OpenAI-style {"type":"function","function":{"name":..,"arguments":".."}}
  if (typeof r.function === 'object' && r.function !== null) return asCall(r.function, names);
  if (typeof r.name !== 'string' || !names.has(r.name)) return undefined;
  for (const k of ARG_KEYS) {
    let v = r[k];
    if (typeof v === 'string') {
      try {
        v = JSON.parse(v);
      } catch {
        return undefined;
      }
    }
    if (typeof v === 'object' && v !== null && !Array.isArray(v)) return { name: r.name, input: v as Record<string, unknown> };
  }
  return undefined;
}

/** Finds tool calls written as JSON text. Only names in `toolNames` count. */
export function scanTextCalls(text: string, toolNames: readonly string[]): TextCallScan {
  const names = new Set(toolNames);
  const calls: TextCall[] = [];
  if (names.size === 0 || !text.includes('{')) return { calls };
  let rest = text;
  for (;;) {
    const json = firstJsonObject(rest);
    if (!json) break;
    let parsed: unknown;
    try {
      parsed = JSON.parse(json);
    } catch {
      break;
    }
    const list = Array.isArray((parsed as { tool_calls?: unknown }).tool_calls) ? ((parsed as { tool_calls: unknown[] }).tool_calls) : [parsed];
    for (const item of list) {
      const c = asCall(item, names);
      if (c) calls.push(c);
    }
    rest = rest.slice(rest.indexOf(json) + json.length);
  }
  if (calls.length > 0) return { calls };
  const m = /"name"\s*:\s*"([A-Za-z0-9_]+)"/.exec(text);
  if (m && names.has(m[1] as string)) return { calls, cutOff: m[1] as string };
  return { calls };
}

/** The note sent back when a text call was cut off. */
export function cutOffNote(name: string): string {
  return (
    `Your ${name} call arrived as plain text and was cut off before it ended, so nothing was saved. ` +
    `Do not write the call as text. Use the ${name} tool itself. ` +
    'Make the file shorter: under 150 lines, no comments, reuse kit parts instead of copying long examples.'
  );
}
