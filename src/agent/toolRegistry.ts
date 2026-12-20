// Registry of the tools a model may call (design 7.4).
// Gates (confirm, accept, final cut, pause, cancel, allow URL) are NOT tools. They exist only
// as JobService methods that pass actor 'ui'. Nothing in this file or in src/agent/tools can
// register one: `invoke` refuses any actor but agent or orchestrator.
import { validateInput, type JsonSchema } from './jsonSchema';
import type { Role } from './modelPicker';
import type { ToolSpec } from './modelClient';
import type { Actor, JobStatus } from '../core/schemas';

export interface ToolContext {
  actor: Actor;
  role: Role;
  jobId: string;
  sceneId?: string;
  signal: AbortSignal;
  /** Paths the run has read through tools, collected for the run log (R20.2). */
  reads?: Set<string>;
}

/** Thrown by a handler to send a readable message back to the model. */
export class ToolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ToolError';
  }
}

export interface ToolDef {
  name: string;
  description: string;
  inputSchema: JsonSchema;
  /** Roles that may see and call the tool. */
  roles: readonly Role[];
  /** When set, the tool works only while the job is in one of these statuses. */
  statuses?: readonly JobStatus[];
  /** The result carries text from files, pages or git. It is handed to the model inside an <untrusted> fence. */
  untrusted?: boolean;
  /** Extra advice added to an "Invalid input" answer, so a model that keeps sending the same bad call can fix it. */
  invalidHint?(input: Record<string, unknown>): string | undefined;
  handler(input: Record<string, unknown>, ctx: ToolContext): Promise<string>;
}

export interface ToolResult {
  ok: boolean;
  text: string;
}

export interface ToolRegistryDeps {
  jobStatus(jobId: string): Promise<JobStatus>;
  redact(text: string): string;
  /** Longest tool result handed back to a model, in characters. */
  maxResultChars?: number;
}

/** Marks tool output as data. A closing tag inside the text is defanged so the content cannot end the fence. */
export function fenceUntrusted(source: string, text: string): string {
  const safe = text.replace(/<(\/?)\s*untrusted/gi, '<\u200b$1untrusted');
  return `<untrusted source="${source}">\n${safe}\n</untrusted>`;
}

const ALLOWED_ACTORS: readonly Actor[] = ['agent', 'orchestrator'];

export class ToolRegistry {
  private readonly tools = new Map<string, ToolDef>();

  constructor(private readonly deps: ToolRegistryDeps) {}

  register(def: ToolDef): void {
    if (this.tools.has(def.name)) throw new Error(`Tool ${def.name} is already registered.`);
    if (def.roles.length === 0) throw new Error(`Tool ${def.name} has no role.`);
    this.tools.set(def.name, def);
  }

  names(): string[] {
    return [...this.tools.keys()];
  }

  get(name: string): ToolDef | undefined {
    return this.tools.get(name);
  }

  /** The tools one role sees. */
  specsFor(role: Role): ToolSpec[] {
    return [...this.tools.values()]
      .filter((t) => t.roles.includes(role))
      .map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema }));
  }

  /** Always resolves. A refusal or an error comes back as readable text with ok:false. */
  async invoke(name: string, input: unknown, ctx: ToolContext): Promise<ToolResult> {
    const def = this.tools.get(name);
    if (!def) return this.fail(`Unknown tool ${name}. Available tools: ${this.specsFor(ctx.role).map((t) => t.name).join(', ') || 'none'}.`);
    if (!ALLOWED_ACTORS.includes(ctx.actor)) return this.fail(`Refused: actor ${ctx.actor} may not call tools.`);
    if (!def.roles.includes(ctx.role)) return this.fail(`Tool ${name} is not available to role ${ctx.role}.`);
    const problems = validateInput(def.inputSchema, input ?? {});
    if (problems.length > 0) {
      const hint = def.invalidHint?.((input ?? {}) as Record<string, unknown>);
      return this.fail(`Invalid input for ${name}:\n- ${problems.join('\n- ')}${hint ? `\n${hint}` : ''}`);
    }
    if (def.statuses) {
      const status = await this.deps.jobStatus(ctx.jobId);
      if (!def.statuses.includes(status)) {
        return this.fail(`Tool ${name} cannot be used while the job is ${status}. It works while the job is ${def.statuses.join(' or ')}.`);
      }
    }
    try {
      const text = await def.handler((input ?? {}) as Record<string, unknown>, ctx);
      const clipped = this.clip(this.deps.redact(text));
      return { ok: true, text: def.untrusted ? fenceUntrusted(def.name, clipped) : clipped };
    } catch (err) {
      if (err instanceof ToolError) return this.fail(err.message);
      if (ctx.signal.aborted) throw err;
      return this.fail(`${name} failed: ${(err as Error).message}`);
    }
  }

  private fail(text: string): ToolResult {
    return { ok: false, text: this.clip(this.deps.redact(text)) };
  }

  private clip(text: string): string {
    const max = this.deps.maxResultChars ?? 20000;
    return text.length <= max ? text : `${text.slice(0, max)}\n[output cut at ${max} characters]`;
  }
}
