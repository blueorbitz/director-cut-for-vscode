// ModelClient over the VS Code language model API (`vscode.lm`). The only file in src/agent that imports `vscode`.
// Message shapes follow the model spike (spike/model-spike/extension.js), which was proven on Copilot models:
//  - no system role (instructions are the first user message);
//  - an assistant message carries LanguageModelToolCallPart, the next user message carries LanguageModelToolResultPart;
//  - a user message with tool results also keeps a text part, because Copilot Auto refuses a result-only message.
import * as vscode from 'vscode';
import { ModelError, type ChatModel, type ModelClient, type Msg, type StreamEvent, type ToolSpec } from './modelClient';

const RESULT_HINT = 'Here is the tool result. Continue with the task.';
const MAX_RETRIES = 2;

const keyOf = (m: { vendor: string; id: string }): string => `${m.vendor}\u0000${m.id}`;

export function toChatModel(m: vscode.LanguageModelChat): ChatModel {
  // VS Code 1.104 typings omit capabilities on LanguageModelChat, but the object has it (proven in the spike).
  const caps = (m as unknown as { capabilities?: { supportsToolCalling?: boolean | number; toolCalling?: boolean | number } }).capabilities;
  return {
    id: m.id,
    vendor: m.vendor,
    name: m.name,
    family: m.family,
    maxInputTokens: m.maxInputTokens,
    toolCalling: Boolean(caps?.supportsToolCalling ?? caps?.toolCalling)
  };
}

/** Builds the vscode messages. Exported for tests that run inside VS Code. */
export function toVsCodeMessages(messages: readonly Msg[]): vscode.LanguageModelChatMessage[] {
  return messages.map((m) => {
    let hasText = false;
    if (m.role === 'user') {
      const parts: Array<vscode.LanguageModelTextPart | vscode.LanguageModelToolResultPart> = [];
      // Tool results first, then the text, as in the spike.
      for (const p of m.parts) if (p.type === 'toolResult') parts.push(new vscode.LanguageModelToolResultPart(p.id, [new vscode.LanguageModelTextPart(p.text)]));
      for (const p of m.parts) {
        if (p.type === 'text' && p.text.length > 0) {
          parts.push(new vscode.LanguageModelTextPart(p.text));
          hasText = true;
        }
      }
      if (parts.length > 0 && !hasText && m.parts.some((p) => p.type === 'toolResult')) parts.push(new vscode.LanguageModelTextPart(RESULT_HINT));
      if (parts.length === 0) parts.push(new vscode.LanguageModelTextPart(' '));
      return vscode.LanguageModelChatMessage.User(parts);
    }
    const parts: Array<vscode.LanguageModelTextPart | vscode.LanguageModelToolCallPart> = [];
    for (const p of m.parts) {
      if (p.type === 'text' && p.text.length > 0) parts.push(new vscode.LanguageModelTextPart(p.text));
      else if (p.type === 'toolCall') parts.push(new vscode.LanguageModelToolCallPart(p.id, p.name, p.input));
    }
    if (parts.length === 0) parts.push(new vscode.LanguageModelTextPart(' '));
    return vscode.LanguageModelChatMessage.Assistant(parts);
  });
}

/** Maps anything thrown by the model API to a ModelError. */
export function mapModelError(err: unknown, aborted: boolean): ModelError {
  if (err instanceof ModelError) return err;
  if (aborted || err instanceof vscode.CancellationError) return new ModelError('cancelled', 'The request was cancelled.', err);
  const message = err instanceof Error ? err.message : String(err);
  if (err instanceof vscode.LanguageModelError) {
    switch (err.code) {
      case vscode.LanguageModelError.NoPermissions().code:
        return new ModelError('consent', 'The model needs your permission. Allow Director\'s Cut to use it, then retry.', err);
      case vscode.LanguageModelError.Blocked().code:
        return new ModelError('policy', `The model refused the request: ${message}`, err);
      case vscode.LanguageModelError.NotFound().code:
        return new ModelError('noModel', `The model is not available: ${message}`, err);
      default:
        break;
    }
  }
  if (/quota|rate.?limit|too many requests|429|exceeded/i.test(message)) return new ModelError('quota', message, err);
  if (err instanceof vscode.LanguageModelError) return new ModelError('provider', message, err);
  return new ModelError('unknown', message, err);
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
    function done() {
      clearTimeout(t);
      signal.removeEventListener('abort', done);
      resolve();
    }
  });
}

export class VsCodeModelClient implements ModelClient {
  private readonly cache = new Map<string, vscode.LanguageModelChat>();

  /** No vendor filter: every model from every provider the user has (design 7.1). */
  async list(): Promise<ChatModel[]> {
    const models = await vscode.lm.selectChatModels();
    this.cache.clear();
    for (const m of models) this.cache.set(keyOf(m), m);
    return models.map(toChatModel);
  }

  private async resolve(model: ChatModel): Promise<vscode.LanguageModelChat> {
    const hit = this.cache.get(keyOf(model));
    if (hit) return hit;
    await this.list();
    const found = this.cache.get(keyOf(model));
    if (!found) throw new ModelError('noModel', `Model ${model.name} (${model.vendor}) is not available any more. Pick another model.`);
    return found;
  }

  async *send(model: ChatModel, messages: readonly Msg[], tools: readonly ToolSpec[], signal: AbortSignal): AsyncIterable<StreamEvent> {
    if (signal.aborted) throw new ModelError('cancelled', 'The request was cancelled.');
    if (tools.length > 0 && !model.toolCalling) throw new ModelError('noTools', `${model.name} does not support tool calling. Pick another model.`);
    const lm = await this.resolve(model);
    const cts = new vscode.CancellationTokenSource();
    const onAbort = (): void => cts.cancel();
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      const vsMessages = toVsCodeMessages(messages);
      const options: vscode.LanguageModelChatRequestOptions = {
        tools: tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema }))
      };
      for (let attempt = 0; ; attempt++) {
        let started = false;
        try {
          const res = await lm.sendRequest(vsMessages, options, cts.token);
          for await (const part of res.stream) {
            started = true;
            if (part instanceof vscode.LanguageModelTextPart) yield { type: 'text', value: part.value };
            else if (part instanceof vscode.LanguageModelToolCallPart) {
              yield { type: 'toolCall', id: part.callId, name: part.name, input: part.input as Record<string, unknown> };
            }
          }
          return;
        } catch (err) {
          const mapped = mapModelError(err, signal.aborted || cts.token.isCancellationRequested);
          // Retry provider errors only, and only before anything was streamed (a retry would repeat text).
          if (mapped.kind !== 'provider' || started || attempt >= MAX_RETRIES) throw mapped;
          await sleep(400 * 2 ** attempt, signal);
          if (signal.aborted) throw new ModelError('cancelled', 'The request was cancelled.');
        }
      }
    } finally {
      signal.removeEventListener('abort', onAbort);
      cts.dispose();
    }
  }

  async countTokens(model: ChatModel, text: string): Promise<number> {
    const lm = await this.resolve(model);
    return lm.countTokens(text);
  }
}
