import { ModelError } from '../../src/agent/modelClient';
import type { ChatModel, ModelClient, ModelErrorKind, Msg, StreamEvent, ToolSpec } from '../../src/agent/modelClient';

export function makeModel(over: Partial<ChatModel> = {}): ChatModel {
  return { id: 'fake-1', vendor: 'fake', name: 'Fake One', family: 'fake', maxInputTokens: 100000, toolCalling: true, ...over };
}

export interface SendCall {
  model: ChatModel;
  messages: Msg[];
  tools: ToolSpec[];
}

export type Reply =
  | { kind: 'events'; events: StreamEvent[] }
  | { kind: 'error'; error: ModelError; afterEvents?: StreamEvent[] }
  | { kind: 'fn'; fn: (call: SendCall) => Reply | StreamEvent[] }
  /** Waits until the signal aborts, then throws a cancelled ModelError. */
  | { kind: 'hang' };

/** Reply helpers for scripting. */
export const say = (text: string): Reply => ({ kind: 'events', events: [{ type: 'text', value: text }] });
export const call = (name: string, input: Record<string, unknown> = {}, id?: string): StreamEvent => ({
  type: 'toolCall',
  id: id ?? `call-${name}-${Math.random().toString(36).slice(2, 8)}`,
  name,
  input
});
export const calls = (...events: StreamEvent[]): Reply => ({ kind: 'events', events });
export const fail = (kind: ModelErrorKind, message = `${kind} failure`): Reply => ({ kind: 'error', error: new ModelError(kind, message) });
export const hang = (): Reply => ({ kind: 'hang' });
export const reply = (fn: (c: SendCall) => Reply | StreamEvent[]): Reply => ({ kind: 'fn', fn });

/**
 * Scripted ModelClient. Replies are consumed in order, one per `send`.
 * When the script is empty it answers with `fallback` text (default: a short done message).
 * It also enforces the message rule: a user message with tool results must carry a text part.
 */
export class FakeModelClient implements ModelClient {
  models: ChatModel[];
  readonly calls: SendCall[] = [];
  private readonly script: Reply[] = [];
  fallback: Reply = say('Done.');
  /** Violations of the message rules seen so far. Tests assert this is empty. */
  readonly violations: string[] = [];
  listError?: ModelError;

  constructor(models: ChatModel[] = [makeModel()]) {
    this.models = models;
  }

  enqueue(...replies: Reply[]): this {
    this.script.push(...replies);
    return this;
  }

  get remaining(): number {
    return this.script.length;
  }

  /** Text of the first user message of a call, which holds the role prompt. */
  firstPrompt(i = 0): string {
    const first = this.calls[i]?.messages[0];
    return (first?.parts ?? []).map((p) => (p.type === 'text' ? p.text : '')).join('\n');
  }

  async list(): Promise<ChatModel[]> {
    if (this.listError) throw this.listError;
    return this.models;
  }

  async countTokens(_model: ChatModel, text: string): Promise<number> {
    return Math.ceil(text.length / 4);
  }

  async *send(model: ChatModel, messages: readonly Msg[], tools: readonly ToolSpec[], signal: AbortSignal): AsyncIterable<StreamEvent> {
    const snapshot: SendCall = { model, messages: structuredClone([...messages]), tools: [...tools] };
    this.calls.push(snapshot);
    this.checkRules(snapshot.messages);
    if (signal.aborted) throw new ModelError('cancelled', 'cancelled');
    let r: Reply = this.script.shift() ?? this.fallback;
    while (r.kind === 'fn') {
      const out = r.fn(snapshot);
      r = Array.isArray(out) ? { kind: 'events', events: out } : out;
    }
    if (r.kind === 'hang') {
      await new Promise<void>((resolve) => {
        if (signal.aborted) resolve();
        signal.addEventListener('abort', () => resolve(), { once: true });
      });
      throw new ModelError('cancelled', 'cancelled');
    }
    if (r.kind === 'error') {
      for (const e of r.afterEvents ?? []) yield e;
      throw r.error;
    }
    for (const e of r.events) {
      if (signal.aborted) throw new ModelError('cancelled', 'cancelled');
      yield e;
    }
  }

  private checkRules(messages: Msg[]): void {
    messages.forEach((m, i) => {
      if (m.role === 'user' && m.parts.some((p) => p.type === 'toolResult') && !m.parts.some((p) => p.type === 'text')) {
        this.violations.push(`message ${i}: user message with tool results has no text part`);
      }
    });
    if (messages[0]?.role !== 'user') this.violations.push('first message must be a user message');
  }
}
