import { ModelError } from '../../src/agent/modelClient';
import type { ChatModel, ModelClient, ModelErrorKind, Msg, StreamEvent, ToolSpec } from '../../src/agent/modelClient';
import type { Scene } from '../../src/core/schemas';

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

// ---------------------------------------------------------------- auto pilot for pipeline tests

export const GOOD_SCENE = `import React from "react";
import { AbsoluteFill } from "remotion";
import { SceneFrame, type SceneProps } from "@dc/kit";
export default function Scene(props: SceneProps) {
  return <SceneFrame scene={props}><AbsoluteFill /></SceneFrame>;
}
`;

export interface AutoPilotOptions {
  /** The first storyboard. */
  scenes?: Scene[];
  /** Tool call input for edit_storyboard, given the request text and the current version. */
  edit?: (taskText: string, version: number) => Record<string, unknown> | undefined;
  /** Scene code per scene and attempt (1-based). */
  sceneTsx?: (sceneId: string, attempt: number) => string;
  narration?: (sceneId: string, taskText: string) => string;
  /** Text the chat role answers with. */
  chatReply?: (taskText: string, lastUserText: string) => Reply | StreamEvent[];
  /** Replace the reply for a role and task, return undefined to use the default. */
  override?: (role: string, taskText: string, call: SendCall) => Reply | StreamEvent[] | undefined;
}

const ROLE_MARKERS: Array<[string, string]> = [
  ['You are the director', 'director'],
  ['You are the capture agent', 'capture'],
  ['You are the voiceover agent', 'voiceover'],
  ['You are the scene builder', 'scene-builder'],
  ['You are the assistant in the Director', 'chat']
];

export function roleOfPrompt(text: string): string {
  for (const [marker, role] of ROLE_MARKERS) if (text.startsWith(marker)) return role;
  return 'unknown';
}

/**
 * Makes the client answer by role, so a whole pipeline runs without a script per call:
 * the director saves or edits the storyboard, capture records, voiceover synthesizes,
 * the scene builder writes a scene that passes, the chat role answers with text.
 */
export function autoPilot(client: FakeModelClient, opts: AutoPilotOptions = {}): void {
  const scenes: Scene[] =
    opts.scenes ??
    [1, 2, 3].map((n) => ({ id: `s${n}`, title: `Scene ${n}`, kind: 'faux' as const, seconds: 8, narration: `Idea for scene ${n}.` }));
  client.fallback = reply((c) => {
    const first = c.messages[0]?.parts.find((p) => p.type === 'text');
    const text = first && first.type === 'text' ? first.text : '';
    const role = roleOfPrompt(text);
    const o = opts.override?.(role, text, c);
    if (o) return o;
    const last = c.messages[c.messages.length - 1];
    const results = (last?.parts ?? []).filter((p) => p.type === 'toolResult');
    const sceneId = /scene (\S+) \(/.exec(text)?.[1] ?? /scene (\S+)\b/.exec(text)?.[1] ?? 's1';
    const firstTurn = c.messages.length === 1;
    const resultText = results.map((r) => (r.type === 'toolResult' ? r.text : '')).join('\n');
    switch (role) {
      case 'director':
        if (!firstTurn) return [{ type: 'text', value: 'Done.' }];
        if (text.includes('Create the first storyboard')) return [call('save_storyboard', { scenes, summary: 'first draft' })];
        {
          const version = Number(/at version (\d+)/.exec(text)?.[1] ?? '1');
          const edit = opts.edit?.(text, version);
          return edit ? [call('edit_storyboard', edit)] : [{ type: 'text', value: 'Nothing to change.' }];
        }
      case 'capture':
        return firstTurn ? [call('capture_scene', {})] : [{ type: 'text', value: 'ok' }];
      case 'voiceover':
        return firstTurn
          ? [call('synthesize_scene', { text: opts.narration?.(sceneId, text) ?? `Narration for ${sceneId} that is about ten words long, give or take.` })]
          : [{ type: 'text', value: 'Voice made.' }];
      case 'scene-builder': {
        const attempt = c.messages.filter((m) => m.role === 'assistant').length + 1;
        if (firstTurn || (resultText.startsWith('errors') && attempt <= 8)) {
          return [call('write_scene', { sceneTsx: opts.sceneTsx?.(sceneId, attempt) ?? GOOD_SCENE })];
        }
        return [{ type: 'text', value: 'Scene written.' }];
      }
      case 'chat': {
        const lastUser = [...c.messages].reverse().find((m) => m.role === 'user');
        const lastUserText = (lastUser?.parts ?? []).map((p) => (p.type === 'text' ? p.text : '')).join('\n');
        return opts.chatReply?.(text, lastUserText) ?? [{ type: 'text', value: 'Okay.' }];
      }
      default:
        return [{ type: 'text', value: 'Done.' }];
    }
  });
}