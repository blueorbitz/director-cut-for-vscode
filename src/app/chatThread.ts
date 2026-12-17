// The chat thread of a job (design 8.1). `chat.jsonl` is append-only. A run row is written once when
// it starts and again when it ends, with the same id; reading keeps the first position and the last text.
// Both the panel chat and @director read and write through this class, so they always match.
import type { Clock } from '../core/clock';
import type { JobStore } from '../core/jobStore';
import type { JobState } from '../core/schemas';
import type { ChatEntryView } from '../shared/protocol';
import type { RunRow } from '../agent/runner';

const KINDS: readonly ChatEntryView['kind'][] = ['user', 'assistant', 'run', 'note'];

function isEntry(v: unknown): v is ChatEntryView {
  if (typeof v !== 'object' || v === null) return false;
  const e = v as Record<string, unknown>;
  return typeof e.id === 'string' && typeof e.at === 'string' && typeof e.kind === 'string' && (KINDS as readonly string[]).includes(e.kind);
}

export interface SnapshotInput {
  state: JobState;
  scenes: Array<{ id: string; title: string; kind: string; seconds: number }>;
  run: { live: boolean; paused: boolean; interrupted: boolean; sceneId?: string; label?: string };
}

export class ChatThread {
  private counter = 0;

  constructor(
    private readonly store: JobStore,
    private readonly clock: Clock,
    private readonly redact: (t: string) => string,
    private readonly onChange: (jobId: string) => void
  ) {}

  private nextId(prefix: string): string {
    this.counter += 1;
    return `${prefix}-${Date.now().toString(36)}-${this.counter}`;
  }

  /** Entries in order. A run row shows its latest state. */
  async list(jobId: string): Promise<ChatEntryView[]> {
    const raw = await this.store.readLog(jobId, 'chat.jsonl');
    const order: string[] = [];
    const byId = new Map<string, ChatEntryView>();
    for (const r of raw) {
      if (!isEntry(r)) continue;
      if (!byId.has(r.id)) order.push(r.id);
      byId.set(r.id, r);
    }
    return order.map((id) => byId.get(id) as ChatEntryView);
  }

  async say(jobId: string, kind: 'user' | 'assistant' | 'note', text: string): Promise<ChatEntryView> {
    const entry: ChatEntryView = { id: this.nextId(kind), at: this.clock.iso(), kind, text: this.redact(text) };
    await this.store.appendLog(jobId, 'chat.jsonl', entry);
    this.onChange(jobId);
    return entry;
  }

  /** Writes or updates a run row from the agent runner. */
  async appendRun(row: RunRow): Promise<void> {
    // RunRow carries the model name once the runner reports it; older rows have none.
    const model = (row as { model?: unknown }).model;
    const entry: ChatEntryView = {
      id: row.runId,
      at: this.clock.iso(),
      kind: 'run',
      run: { role: row.role, status: row.status, label: row.label, ...(row.sceneId ? { sceneId: row.sceneId } : {}), ...(row.detail ? { detail: row.detail } : {}), ...(typeof model === 'string' && model ? { model } : {}) }
    };
    await this.store.appendLog(row.jobId, 'chat.jsonl', entry);
    this.onChange(row.jobId);
  }

  /** Last `n` user and assistant lines, oldest first, for the model. */
  async recentLines(jobId: string, n = 10): Promise<string[]> {
    const entries = (await this.list(jobId)).filter((e) => e.kind === 'user' || e.kind === 'assistant' || e.kind === 'note');
    return entries.slice(-n).map((e) => `${e.kind === 'user' ? 'user' : e.kind === 'assistant' ? 'assistant' : 'note'}: ${e.text ?? ''}`);
  }

  /** The state of the job as plain text, rebuilt for every turn. */
  snapshot(input: SnapshotInput): string {
    const { state, scenes, run } = input;
    const lines = [`Job: ${state.title} (${state.id})`, `Status: ${state.status}${run.interrupted ? ' (interrupted, no run is working on it)' : ''}`];
    lines.push(`Run: ${run.live ? (run.paused ? 'paused' : 'working') : 'idle'}${run.sceneId ? `, scene ${run.sceneId}` : ''}${run.label ? `, ${run.label}` : ''}`);
    lines.push(`Storyboard version: ${state.storyboardVersion}`);
    if (state.error) lines.push(`Error: ${state.error}`);
    if (scenes.length) {
      lines.push('Scenes:');
      for (const s of scenes) {
        const st = state.scenes[s.id];
        lines.push(`- ${s.id} "${s.title}" ${s.kind} ${s.seconds}s: ${st?.status ?? 'pending'}${st && st.version > 0 ? ` v${st.version}` : ''}${st?.error ? ` (${st.error})` : ''}`);
      }
    }
    lines.push(`Queued requests: ${state.requests.length}${state.requests.map((r) => `\n- ${r.id} ${r.type}${r.sceneId ? ` ${r.sceneId}` : ''}: ${r.text.slice(0, 120)}`).join('')}`);
    return this.redact(lines.join('\n'));
  }
}
