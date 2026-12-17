// Builds the first user message of a run (design 7.1). The VS Code model API has no system
// role, so the role prompt goes first. When the text does not fit the model, the lowest
// priority sections are cut first. The role prompt and the task are never cut.
import type { ChatModel, ModelClient } from './modelClient';
import { fenceUntrusted } from './toolRegistry';

export interface ContextFile {
  /** Workspace-relative or job-relative path, recorded in the run log (R20.2). */
  path: string;
  text: string;
}

export interface ContextInput {
  /** Role prompt plus skills. Never trimmed. */
  rolePrompt: string;
  /** What this run must do. Never trimmed. */
  task: string;
  /** State of the job: status, scenes, pending requests. */
  snapshot?: string;
  sceneFiles?: ContextFile[];
  /** Newest last. */
  chat?: string[];
  extraFiles?: ContextFile[];
}

export interface BuiltContext {
  text: string;
  /** Paths of every file whose content went into the text (possibly cut). */
  files: string[];
  /** Names of sections that were cut or dropped. */
  trimmed: string[];
  tokens: number;
}

interface Section {
  name: string;
  /** Lower number is kept longer. */
  priority: number;
  head: string;
  body: string;
  file?: string;
}

/** Share of the model's input window the first message may use. The rest is for tool results and answers. */
export const DEFAULT_BUDGET_SHARE = 0.6;
const CUT_NOTE = '\n[cut to fit the model window]';

export class ContextBuilder {
  constructor(
    private readonly client: Pick<ModelClient, 'countTokens'>,
    private readonly budgetShare = DEFAULT_BUDGET_SHARE
  ) {}

  async count(model: ChatModel, text: string): Promise<number> {
    if (this.client.countTokens) {
      try {
        return await this.client.countTokens(model, text);
      } catch {
        // fall back to the estimate
      }
    }
    return Math.ceil(text.length / 4);
  }

  async build(model: ChatModel, input: ContextInput): Promise<BuiltContext> {
    const fixedHead = `${input.rolePrompt.trim()}\n\n# Task\n${input.task.trim()}`;
    const sections: Section[] = [];
    if (input.snapshot) sections.push({ name: 'snapshot', priority: 1, head: '# Job snapshot', body: input.snapshot });
    for (const f of input.sceneFiles ?? []) sections.push({ name: `scene file ${f.path}`, priority: 2, head: `# File ${f.path}`, body: f.text, file: f.path });
    const chat = input.chat ?? [];
    const recent = chat.slice(-6);
    const older = chat.slice(0, Math.max(0, chat.length - 6));
    if (recent.length > 0) sections.push({ name: 'recent chat', priority: 3, head: '# Recent chat', body: recent.join('\n') });
    if (older.length > 0) sections.push({ name: 'older chat', priority: 4, head: '# Older chat', body: older.join('\n') });
    for (const f of input.extraFiles ?? []) sections.push({ name: `file ${f.path}`, priority: 5, head: `# File ${f.path}`, body: f.text, file: f.path });

    const budget = Math.floor(model.maxInputTokens * this.budgetShare);
    const trimmed: string[] = [];
    const render = (): string => {
      const parts = [fixedHead];
      // keep a stable reading order: snapshot, files, chat
      for (const s of [...sections].sort((a, b) => order(a) - order(b))) parts.push(`${s.head}\n${s.file ? fenceUntrusted('file', s.body) : s.body}`);
      return parts.join('\n\n');
    };

    let text = render();
    let tokens = await this.count(model, text);
    // Cut lowest priority (highest number) first; within a priority, the last one first.
    while (tokens > budget && sections.length > 0) {
      let idx = -1;
      for (let i = 0; i < sections.length; i++) {
        const s = sections[i];
        if (s && (idx < 0 || s.priority >= (sections[idx]?.priority ?? 0))) idx = i;
      }
      const victim = sections[idx];
      if (!victim) break;
      const overshoot = tokens - budget;
      const cutChars = overshoot * 4 + CUT_NOTE.length;
      const body = victim.body.endsWith(CUT_NOTE) ? victim.body.slice(0, -CUT_NOTE.length) : victim.body;
      if (body.length > cutChars + 200) {
        victim.body = body.slice(0, body.length - cutChars) + CUT_NOTE;
        trimmed.push(victim.name);
      } else {
        sections.splice(idx, 1);
        trimmed.push(victim.name);
      }
      text = render();
      tokens = await this.count(model, text);
    }
    const files = sections.filter((s) => s.file).map((s) => s.file as string);
    return { text, files, trimmed: [...new Set(trimmed)], tokens };
  }
}

function order(s: Section): number {
  // snapshot (1), scene files (2), chat: older before recent for reading, extra files last
  if (s.priority === 4) return 3;
  if (s.priority === 3) return 4;
  return s.priority;
}
