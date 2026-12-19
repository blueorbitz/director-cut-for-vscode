// Contract between the agent layer and a model provider. No `vscode` import here.
// The VS Code implementation lives in src/agent/vsCodeModelClient.ts.

export interface ChatModel {
  /** Provider's id for the model. Never match on this or on `vendor` to change behaviour. */
  id: string;
  vendor: string;
  name: string;
  family?: string;
  maxInputTokens: number;
  /** Whether the model advertises tool calling. */
  toolCalling: boolean;
  /** What the model says about images (capabilities.imageInput): true, false, or missing when it does not say. Never guessed from the name. */
  imageInput?: boolean;
}

export type MsgPart =
  | { type: 'text'; text: string }
  | { type: 'toolCall'; id: string; name: string; input: Record<string, unknown> }
  | { type: 'toolResult'; id: string; text: string }
  /** A picture for a model that can see. Only the critic sends these. */
  | { type: 'image'; mime: 'image/jpeg' | 'image/png'; base64: string };

/** The VS Code model API has no system role. Put instructions in the first user message. */
export interface Msg {
  role: 'user' | 'assistant';
  parts: MsgPart[];
}

export interface ToolSpec {
  name: string;
  description: string;
  /** JSON schema of the input object. */
  inputSchema: Record<string, unknown>;
}

export type StreamEvent =
  | { type: 'text'; value: string }
  | { type: 'toolCall'; id: string; name: string; input: Record<string, unknown> };

export type ModelErrorKind = 'consent' | 'quota' | 'provider' | 'policy' | 'cancelled' | 'contextTooLong' | 'noModel' | 'noTools' | 'noImages' | 'unknown';

export class ModelError extends Error {
  constructor(
    readonly kind: ModelErrorKind,
    message: string,
    override readonly cause?: unknown
  ) {
    super(message);
    this.name = 'ModelError';
  }
}

/** Kind of error a provider message describes, when the text says. Context length is checked before quota: "context length exceeded" is not a quota error. */
export function classifyModelMessage(message: string): 'contextTooLong' | 'quota' | undefined {
  if (/context[ _-]?(length|window)|maximum context|input (is )?too long|prompt is too long|too many tokens|token limit|max(imum)? (input )?tokens/i.test(message)) return 'contextTooLong';
  if (/quota|rate.?limit|too many requests|\b429\b/i.test(message)) return 'quota';
  return undefined;
}

export interface ModelClient {
  /** Every model the user can pick, from every provider. No vendor filter. */
  list(): Promise<ChatModel[]>;
  /**
   * Sends one request and streams the answer. Throws ModelError.
   * Rule: a user message that carries tool results must also carry a text part (Copilot Auto needs it).
   */
  send(model: ChatModel, messages: readonly Msg[], tools: readonly ToolSpec[], signal: AbortSignal): AsyncIterable<StreamEvent>;
  /** Optional exact token count. Callers fall back to chars / 4. */
  countTokens?(model: ChatModel, text: string): Promise<number>;
}
