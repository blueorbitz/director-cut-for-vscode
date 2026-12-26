// ModelClient over the VS Code language model API (`vscode.lm`). The only file in src/agent that imports `vscode`.
// Message shapes follow the model spike (spike/model-spike/extension.js), which was proven on Copilot models:
//  - no system role (instructions are the first user message);
//  - an assistant message carries LanguageModelToolCallPart, the next user message carries LanguageModelToolResultPart;
//  - a user message with tool results also keeps a text part, because Copilot Auto refuses a result-only message.
//    Some providers (the AWS Bedrock chat extension) refuse the opposite: a tool result message must hold tool
//    results only. The client learns which one a model needs from its first refusal and remembers it per model.
import * as vscode from 'vscode';
import { reasoningOptions, type Effort } from '../core/reasoning';
import { ModelError, classifyModelMessage, type ChatModel, type ModelClient, type Msg, type StreamEvent, type ToolSpec } from './modelClient';

const RESULT_HINT = 'Here is the tool result. Continue with the task.';

const keyOf = (m: { vendor: string; id: string }): string => `${m.vendor}\u0000${m.id}`;

export function toChatModel(m: vscode.LanguageModelChat): ChatModel {
  // VS Code 1.104 typings omit capabilities on LanguageModelChat, but the object has it (proven in the spike).
  const caps = (m as unknown as { capabilities?: { supportsToolCalling?: boolean | number; toolCalling?: boolean | number; imageInput?: boolean } }).capabilities;
  return {
    id: m.id,
    vendor: m.vendor,
    name: m.name,
    family: m.family,
    maxInputTokens: m.maxInputTokens,
    toolCalling: Boolean(caps?.supportsToolCalling ?? caps?.toolCalling),
    ...(typeof caps?.imageInput === 'boolean' ? { imageInput: caps.imageInput } : {})
  };
}

/** How a user message that answers tool calls is shaped: results plus a text part (default), or results only. */
export type ResultStyle = 'withText' | 'resultsOnly';

/** A refusal that says the tool result message may hold only tool results (Bedrock chat extension and similar). */
export const RESULTS_ONLY_REFUSAL = /ToolResultPart|tool ?result|toolUse|callId/i;
/** A refusal that says the request needs text to route on (Copilot Auto). */
export const NEEDS_TEXT_REFUSAL = /needs a prompt|route a request|must (contain|include) text|empty (prompt|message)/i;

/**
 * A picture as a message part. VS Code 1.104 has no LanguageModelDataPart in its typings (spike S2); a newer VS Code has one, so
 * it is read at run time. Without it the request fails with a clear error instead of sending the picture as text.
 */
export function imagePart(mime: string, base64: string): vscode.LanguageModelTextPart {
  // Typed as a text part only because the typings have no data part; the message constructor takes either.
  const api = vscode as unknown as { LanguageModelDataPart?: { image(data: Uint8Array, mime: string): vscode.LanguageModelTextPart } };
  if (!api.LanguageModelDataPart?.image) throw new ModelError('noImages', 'This version of VS Code cannot send pictures to a model. Update VS Code, or use a critic that reads text only.');
  return api.LanguageModelDataPart.image(Buffer.from(base64, 'base64'), mime);
}

/** Builds the vscode messages. Exported for tests that run inside VS Code. */
export function toVsCodeMessages(messages: readonly Msg[], style: ResultStyle = 'withText'): vscode.LanguageModelChatMessage[] {
  return messages.map((m) => {
    let hasText = false;
    if (m.role === 'user' && style === 'resultsOnly' && m.parts.some((p) => p.type === 'toolResult')) {
      return vscode.LanguageModelChatMessage.User(
        m.parts.flatMap((p) => (p.type === 'toolResult' ? [new vscode.LanguageModelToolResultPart(p.id, [new vscode.LanguageModelTextPart(p.text)])] : []))
      );
    }
    if (m.role === 'user') {
      const parts: Array<vscode.LanguageModelTextPart | vscode.LanguageModelToolResultPart> = [];
      // Tool results first, then the text, as in the spike.
      for (const p of m.parts) if (p.type === 'toolResult') parts.push(new vscode.LanguageModelToolResultPart(p.id, [new vscode.LanguageModelTextPart(p.text)]));
      for (const p of m.parts) {
        if (p.type === 'text' && p.text.length > 0) {
          parts.push(new vscode.LanguageModelTextPart(p.text));
          hasText = true;
        } else if (p.type === 'image') parts.push(imagePart(p.mime, p.base64));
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
  const byText = classifyModelMessage(message);
  if (byText) return new ModelError(byText, byText === 'contextTooLong' ? `The request is longer than the model accepts. ${message}` : message, err);
  if (err instanceof vscode.LanguageModelError) return new ModelError('provider', message, err);
  return new ModelError('unknown', message, err);
}

/**
 * Output tokens asked of the provider. Some providers default to 4096 (the AWS Bedrock chat extension), which cuts a
 * whole scene inside a tool call; the cut call is then dropped and the model seems to stop without writing.
 * The provider caps the value at the model's own limit. 0 sends nothing.
 */
// Room for a long scene (2000 lines is about 25k tokens) plus a thinking model's reasoning.
export const DEFAULT_MAX_OUTPUT_TOKENS = 32768;

const THINKING_REFUSAL = /reasoning|effort|thinking|unknown (field|parameter|option)|unsupported (field|parameter|option)|not (supported|permitted)|extra inputs/i;

export class VsCodeModelClient implements ModelClient {
  /** The setting directorsCut.model.reasoning gives the thinking effort for a model, or undefined. */
  constructor(
    private readonly maxOutputTokens: () => number = () => DEFAULT_MAX_OUTPUT_TOKENS,
    private readonly reasoning: (m: { vendor: string; id: string }) => Effort | undefined = () => undefined
  ) {}

  /** Models whose provider refused the thinking options once: they are sent without them from then on. */
  private readonly noReasoning = new Set<string>();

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
      const maxOut = this.maxOutputTokens();
      const key = keyOf(model);
      const effort = this.noReasoning.has(key) ? undefined : this.reasoning(model);
      const options: vscode.LanguageModelChatRequestOptions = {
        tools: tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })),
        ...(maxOut > 0 || effort ? { modelOptions: { ...(maxOut > 0 ? { max_tokens: maxOut, maxTokens: maxOut } : {}), ...reasoningOptions(effort) } } : {})
      };
      const hasResults = messages.some((m) => m.role === 'user' && m.parts.some((p) => p.type === 'toolResult'));
      let style: ResultStyle = this.styles.get(key) ?? 'withText';
      // One request, no retry here: the agent runner owns the retry policy (backoff, and never after output).
      // The one exception: a refusal about the shape of the tool result message, before any output, is sent again
      // once in the other shape, and that shape is remembered for the model.
      for (let attempt = 0; ; attempt++) {
        let yielded = false;
        try {
          const res = await lm.sendRequest(toVsCodeMessages(messages, style), options, cts.token);
          for await (const part of res.stream) {
            if (part instanceof vscode.LanguageModelTextPart) {
              yielded = true;
              yield { type: 'text', value: part.value };
            } else if (part instanceof vscode.LanguageModelToolCallPart) {
              yielded = true;
              yield { type: 'toolCall', id: part.callId, name: part.name, input: part.input as Record<string, unknown> };
            }
          }
          if (hasResults) this.styles.set(key, style);
          return;
        } catch (err) {
          const text = err instanceof Error ? err.message : String(err);
          // A provider that does not know the thinking options may refuse them. Send once more without them, and remember.
          if (effort && attempt === 0 && !yielded && !signal.aborted && THINKING_REFUSAL.test(text)) {
            this.noReasoning.add(key);
            options.modelOptions = maxOut > 0 ? { max_tokens: maxOut, maxTokens: maxOut } : {};
            continue;
          }
          const other: ResultStyle | undefined =
            style === 'withText' && RESULTS_ONLY_REFUSAL.test(text) ? 'resultsOnly' : style === 'resultsOnly' && NEEDS_TEXT_REFUSAL.test(text) ? 'withText' : undefined;
          if (attempt === 0 && !yielded && hasResults && other && !signal.aborted) {
            style = other;
            continue;
          }
          throw mapModelError(err, signal.aborted || cts.token.isCancellationRequested);
        }
      }
    } finally {
      signal.removeEventListener('abort', onAbort);
      cts.dispose();
    }
  }

  /** The result message shape each model needs, learned from refusals (see ResultStyle). */
  private readonly styles = new Map<string, ResultStyle>();

  async countTokens(model: ChatModel, text: string): Promise<number> {
    const lm = await this.resolve(model);
    return lm.countTokens(text);
  }
}
