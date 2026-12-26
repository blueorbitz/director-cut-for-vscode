// The agent loop (design 7.2): send, run the tool calls the model asked for, send the results
// back, repeat until the model answers with text only or maxSteps is reached.
import { ModelError } from './modelClient';
import type { ChatModel, ModelClient, Msg, MsgPart } from './modelClient';
import type { Role } from './modelPicker';
import type { ContextBuilder, ContextInput } from './contextBuilder';
import type { ToolRegistry } from './toolRegistry';
import { cutOffNote, scanTextCalls } from './textCalls';
import type { JobStore } from '../core/jobStore';
import type { Logger } from '../core/ports';
import type { Clock } from '../core/clock';
import { systemClock } from '../core/clock';

export const MAX_STEPS = 25;
export const RESULTS_NOTE = 'Tool results above. Continue.';

/** Tools that only read, for the read budget. */
export const READ_TOOLS: ReadonlySet<string> = new Set(['read_file', 'list_files']);
const BACKOFF_MS = [1000, 2000, 4000];

export interface RunRow {
  runId: string;
  jobId: string;
  role: Role;
  sceneId?: string;
  status: 'running' | 'done' | 'failed';
  label: string;
  detail?: string;
  /** Display name of the model that ran it (C-16). */
  model?: string;
}

export interface RunnerDeps {
  client: ModelClient;
  registry: ToolRegistry;
  context: ContextBuilder;
  store: JobStore;
  log: Logger;
  redact: (text: string) => string;
  /** Rows for the chat thread. */
  onRow?: (row: RunRow) => void;
  /** One line for every live event of a run (a step starts, a tool call ends). Written to activity.jsonl in the job folder. */
  onActivity?: (jobId: string, line: { runId?: string; role: string; sceneId?: string; text: string; level?: 'debug' | 'info' | 'warn' | 'error' }) => void;
  /** Waits `ms`, rejects when the signal aborts. Tests inject an instant version. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  clock?: Clock;
  maxSteps?: number;
}

export interface RunRequest {
  role: Role;
  /** What the model must do now. */
  task: string;
  jobId: string;
  sceneId?: string;
  model: ChatModel;
  signal: AbortSignal;
  /** Role prompt with skills. */
  rolePrompt: string;
  context?: Omit<ContextInput, 'rolePrompt' | 'task'>;
  /** Short label for the chat row, for example "Writing the storyboard". */
  label?: string;
  /** Called with each piece of assistant text as it arrives. */
  onText?: (text: string) => void;
  /**
   * The run is not done until this is true (for example "the scene was written and passes"). When the model stops
   * early, it is told so and goes on, up to `nudges` times.
   */
  mustFinish?: { done: () => boolean | Promise<boolean>; nudge: string; nudges?: number };
  /**
   * At most this many calls to the read tools (read_file, list_files) in the run. After that a read returns a short
   * note instead, so the model stops exploring and does the task.
   */
  readBudget?: number;
  /** Pictures sent after the first message's text, for example screenshots the user attached to feedback. */
  images?: Array<{ mime: 'image/jpeg' | 'image/png'; base64: string }>;
}

export interface RunResult {
  status: 'done' | 'maxSteps';
  text: string;
  steps: number;
  toolCalls: number;
  /** Tool calls that came back with ok:false. */
  toolFailures: number;
}

function defaultSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new ModelError('cancelled', 'cancelled'));
    const t = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(t);
      reject(new ModelError('cancelled', 'cancelled'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

let runCounter = 0;

/**
 * What a run did, for the chat tab's run row: why it ended, how far it got, which tool calls failed and the last thing
 * the model said. So the user can see why it failed instead of retrying blind. Pure.
 */
export function runReport(r: {
  headline: string;
  steps: number;
  maxSteps: number;
  toolCalls: number;
  toolFailures: number;
  reads: number;
  readBudget?: number;
  failures: readonly string[];
  /** Time the whole run took, and the part of it spent waiting for the model. */
  durationMs?: number;
  modelMs?: number;
  lastText: string;
  runId: string;
}): string {
  const lines = [r.headline];
  lines.push(
    `Steps ${r.steps} of ${r.maxSteps}. Tool calls ${r.toolCalls}${r.toolFailures ? `, ${r.toolFailures} failed` : ''}. Files read ${r.reads}${r.readBudget !== undefined ? ` (limit ${r.readBudget})` : ''}.`
  );
  if (r.durationMs !== undefined) {
    lines.push(`Took ${secs(r.durationMs)}${r.modelMs !== undefined ? `, ${secs(r.modelMs)} of it waiting for the model` : ''}.`);
  }
  if (r.failures.length) {
    lines.push('', r.toolFailures > r.failures.length ? `Failed calls (first ${r.failures.length}):` : 'Failed calls:');
    for (const f of r.failures) lines.push(`- ${f}`);
  }
  const said = r.lastText.replace(/<think>[\s\S]*?(<\/think>|$)/gi, ' ').replace(/\s+/g, ' ').trim();
  if (said) lines.push('', `Last thing it said: ${said.length > 400 ? `${said.slice(0, 399)}\u2026` : said}`);
  lines.push('', `Full log: agent-runs.jsonl, run ${r.runId}.`);
  return lines.join('\n');
}

/** The first words of what the model wrote, without its think tags, for the activity line. */
function said(text: string): string {
  const t = text.replace(/<\/?think>/gi, ' ').replace(/\s+/g, ' ').trim();
  return t.length > 160 ? `${t.slice(0, 159)}…` : t;
}

/** One short phrase on what a tool call did, for the reason line of the next round. */
function outcomeOf(c: { name: string; input: Record<string, unknown> }, r: { ok: boolean; text: string }): string {
  const target = typeof c.input.path === 'string' ? c.input.path : typeof c.input.dir === 'string' ? c.input.dir : '';
  const first = r.text.replace(/\s+/g, ' ').trim().slice(0, 220);
  if (READ_TOOLS.has(c.name)) return `it read ${target || 'the project'}`;
  if (c.name === 'write_scene') return r.ok ? (/^ok: .*\bbut it breaks\b/.test(first) ? 'it saved the scene and the checks want some fixes' : 'it saved the scene') : `saving the scene was refused: ${first.slice(0, 120)}`;
  return r.ok ? `it used ${c.name}` : `${c.name} failed: ${first.slice(0, 120)}`;
}

/** Tool names for a line: repeats are counted ("list_files x2"). */
function namesOf(calls: ReadonlyArray<{ name: string }>): string {
  const n = new Map<string, number>();
  for (const c of calls) n.set(c.name, (n.get(c.name) ?? 0) + 1);
  return [...n].map(([name, k]) => (k > 1 ? `${name} x${k}` : name)).join(', ');
}

function stampNow(): string {
  return new Date().toLocaleTimeString('en-GB');
}

function secs(ms: number): string {
  return ms < 10_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms / 1000)} s`;
}

/** Share of the model window a request may fill. The rest is for the answer. */
const WINDOW_SHARE = 0.85;
const STUB = '[earlier tool result removed to fit the model window]';
const KEEP_RECENT_RESULT_MESSAGES = 2;
/** Steps left when a run that must finish is told to finish now. */
const STEPS_WARNING = 3;
/** Failed tool results kept in agent-runs.jsonl, so a failed run can be read later. */
const MAX_LOGGED_FAILURES = 8;
const LAST_RESORT_CHARS = 2000;

function estimateTokens(messages: readonly Msg[]): number {
  let chars = 0;
  for (const m of messages) {
    for (const p of m.parts) {
      if (p.type === 'text') chars += p.text.length;
      else if (p.type === 'toolResult') chars += p.text.length;
      else if (p.type === 'image') chars += Math.ceil(p.base64.length / 20); // a picture costs tokens, not characters: a rough share
      else chars += p.name.length + JSON.stringify(p.input).length;
    }
  }
  return Math.ceil(chars / 4);
}

type Call = { id: string; name: string; input: Record<string, unknown> };

/**
 * Gives every tool call of a step its own id, and drops a call the provider sent twice.
 * Some providers send an empty id, or the same id for every call, or reuse ids across steps. The model API then
 * refuses the next request: "Tool call part must be followed by a User message with a LanguageModelToolResultPart
 * with a matching callId". The ids only have to match inside our own message list, so we pick them.
 */
export function normalizeCalls(calls: readonly Call[], step: number, used: Set<string> = new Set()): Call[] {
  const seen = new Set<string>();
  const out: Call[] = [];
  for (const c of calls) {
    const key = `${c.id}\u0000${c.name}\u0000${JSON.stringify(c.input)}`;
    if (c.id && seen.has(key)) continue;
    seen.add(key);
    // Keep the provider's id when it is usable; pick our own when it is empty or already taken in this run.
    let id = c.id;
    if (!id || used.has(id)) {
      let n = out.length;
      do id = `call_${step}_${n++}`;
      while (used.has(id));
    }
    used.add(id);
    out.push({ ...c, id });
  }
  return out;
}
/**
 * Makes sure every assistant tool call is answered by a tool result in the very next user message, and that every
 * tool result answers a call. Anything left over is fixed so the provider never sees a broken pair.
 */
export function repairToolPairs(messages: Msg[]): void {
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (!m || m.role !== 'assistant') continue;
    const ids = m.parts.filter((p) => p.type === 'toolCall').map((p) => (p as { id: string }).id);
    if (ids.length === 0) continue;
    let next = messages[i + 1];
    if (!next || next.role !== 'user') {
      next = { role: 'user', parts: [{ type: 'text', text: RESULTS_NOTE }] };
      messages.splice(i + 1, 0, next);
    }
    const answered = new Set(next.parts.filter((p) => p.type === 'toolResult').map((p) => (p as { id: string }).id));
    const missing = ids.filter((id) => !answered.has(id));
    if (missing.length > 0) next.parts.unshift(...missing.map((id) => ({ type: 'toolResult' as const, id, text: 'No result was recorded for this call.' })));
    const known = new Set(ids);
    next.parts = next.parts.filter((p) => p.type !== 'toolResult' || known.has(p.id));
    if (!next.parts.some((p) => p.type === 'text')) next.parts.push({ type: 'text', text: RESULTS_NOTE });
  }
  // A tool result with no call right before it is dropped.
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (!m || m.role !== 'user' || !m.parts.some((p) => p.type === 'toolResult')) continue;
    const prev = messages[i - 1];
    const ids = new Set(prev && prev.role === 'assistant' ? prev.parts.filter((p) => p.type === 'toolCall').map((p) => (p as { id: string }).id) : []);
    m.parts = m.parts.filter((p) => p.type !== 'toolResult' || ids.has(p.id));
    if (m.parts.length === 0) m.parts.push({ type: 'text', text: RESULTS_NOTE });
  }
}

/**
 * Keeps a request inside the model window (C-7). Old tool results are replaced by a stub, oldest first,
 * then the newest ones are cut. The first message (role prompt and task) is never cut: when it alone
 * does not fit, the run stops with a clear error instead of a provider failure.
 */
export function fitToWindow(messages: Msg[], maxInputTokens: number): void {
  const limit = Math.floor(maxInputTokens * WINDOW_SHARE);
  if (estimateTokens(messages) <= limit) return;
  const resultMessages = messages.map((m, i) => (i > 0 && m.parts.some((p) => p.type === 'toolResult') ? i : -1)).filter((i) => i >= 0);
  const stubUntil = Math.max(0, resultMessages.length - KEEP_RECENT_RESULT_MESSAGES);
  const pass = (indexes: number[], cutTo: (text: string) => string): void => {
    for (const i of indexes) {
      for (const p of messages[i]?.parts ?? []) {
        if (p.type !== 'toolResult') continue;
        const next = cutTo(p.text);
        if (next.length < p.text.length) p.text = next;
        if (estimateTokens(messages) <= limit) return;
      }
      if (estimateTokens(messages) <= limit) return;
    }
  };
  pass(resultMessages.slice(0, stubUntil), () => STUB);
  if (estimateTokens(messages) > limit) pass(resultMessages.slice(stubUntil), (t) => (t.length > LAST_RESORT_CHARS ? `${t.slice(0, LAST_RESORT_CHARS)}\n[cut to fit the model window]` : t));
  if (estimateTokens(messages) > limit) {
    throw new ModelError(
      'contextTooLong',
      'The instructions and task for this step are longer than the model window allows. Pick a model with a larger context window, or shorten the brief.'
    );
  }
}

export class AgentRunner {
  constructor(private readonly deps: RunnerDeps) {}

  async run(req: RunRequest): Promise<RunResult> {
    const { deps } = this;
    const clock = deps.clock ?? systemClock;
    const maxSteps = deps.maxSteps ?? MAX_STEPS;
    const runId = `run-${Date.now().toString(36)}-${++runCounter}`;
    const label = req.label ?? `Running ${req.role}`;
    const row = (status: RunRow['status'], detail?: string): void => {
      const r: RunRow = { runId, jobId: req.jobId, role: req.role, status, label, model: req.model.name };
      if (req.sceneId) r.sceneId = req.sceneId;
      if (detail) r.detail = deps.redact(detail);
      deps.onRow?.(r);
    };
    const startedAt = clock.iso();
    /** The last few events, shown in the chat row while the run is going, so a long run is not a spinner with no news. */
    const live: string[] = [];
    const note = (text: string, level: 'debug' | 'info' | 'warn' = 'info'): void => {
      // Debug lines (tool timings) go to the stream only. The chat row keeps the last few lines that matter.
      if (level !== 'debug') {
        live.push(`${new Date().toLocaleTimeString('en-GB')} ${text}`);
        if (live.length > 6) live.shift();
        row('running', live.join('\n'));
      }
      if (deps.onActivity) deps.onActivity(req.jobId, { runId, role: req.role, ...(req.sceneId ? { sceneId: req.sceneId } : {}), text: deps.redact(text), ...(level !== 'info' ? { level } : {}) });
      else deps.log[level](deps.redact(text));
    };
    row('running');
    note(`Started with ${req.model.name}.`, 'debug');

    let ctxFiles: string[] = [];
    const reads = new Set<string>();
    let steps = 0;
    let toolCalls = 0;
    let toolFailures = 0;
    const failures: string[] = [];
    let text = '';
    /** Why the next round happens, in plain words. Shown in the activity stream, so a long run does not look like a loop with no reason. */
    let why = 'it reads the task and decides what to look at.';
    const t0 = Date.now();
    /** Timing per step, for the run log: how long the model took and each tool call. */
    const stepLog: Array<{ step: number; modelMs: number; tools: Array<{ name: string; ok: boolean; ms: number }> }> = [];
    let status: RunResult['status'] | 'error' = 'done';
    let errorText: string | undefined;
    try {
      const built = await deps.context.build(req.model, { ...(req.context ?? {}), rolePrompt: req.rolePrompt, task: req.task });
      ctxFiles = built.files;
      const messages: Msg[] = [{ role: 'user', parts: [{ type: 'text', text: built.text }, ...(req.images ?? []).map((i) => ({ type: 'image' as const, ...i }))] }];
      const tools = deps.registry.specsFor(req.role);
      const usedCallIds = new Set<string>();
      let nudgesLeft = req.mustFinish ? (req.mustFinish.nudges ?? 2) : 0;
      let readCount = 0;

      for (;;) {
        if (req.signal.aborted) throw new ModelError('cancelled', 'cancelled');
        if (steps >= maxSteps) {
          status = 'maxSteps';
          break;
        }
        steps += 1;
        fitToWindow(messages, req.model.maxInputTokens);
        repairToolPairs(messages);
        const sentAt = Date.now();
        note(`Round ${steps}. Why: ${why} Waiting for ${req.model.name}.`);
        const { text: stepText, calls: rawCalls } = await this.sendWithRetry(req, messages, tools, (p) => {
          const what = p.chars ? `writing, ${p.chars.toLocaleString('en-US')} characters so far (${secs(p.ms)}): ...${deps.redact(p.tail)}` : `waiting for the model, ${secs(p.ms)}, nothing back yet. It may be thinking or preparing a tool call.`;
          row('running', [...live, `${stampNow()} ${what}`].join('\n'));
        });
        const stepEntry = { step: steps, modelMs: Date.now() - sentAt, tools: [] as Array<{ name: string; ok: boolean; ms: number }> };
        stepLog.push(stepEntry);
        note(`Round ${steps}: ${req.model.name} answered in ${secs(stepEntry.modelMs)}${rawCalls.length ? `, asked for ${namesOf(rawCalls)}` : ', no tool call'}${stepText.trim() ? `. It said: ${said(stepText)}` : '.'}`);
        let calls = normalizeCalls(rawCalls, steps, usedCallIds);
        text = stepText;
        let cutOff: string | undefined;
        if (calls.length === 0 && stepText) {
          // The model wrote the call as text instead of calling the tool: run it, or say it was cut off.
          const scan = scanTextCalls(stepText, tools.map((t) => t.name));
          if (scan.calls.length > 0) {
            note(`Round ${steps}: the model wrote ${namesOf(scan.calls)} as text, so it is run as a tool call.`, 'warn');
            calls = normalizeCalls(scan.calls.map((c) => ({ id: '', ...c })), steps, usedCallIds);
          } else cutOff = scan.cutOff;
        }
        if (calls.length === 0) {
          if (cutOff) {
            note(`Round ${steps}: the model wrote a ${cutOff} call as text and it was cut off.`, 'warn');
            if (nudgesLeft > 0 && (!req.mustFinish || !(await req.mustFinish.done()))) {
              nudgesLeft -= 1;
              messages.push({ role: 'assistant', parts: [{ type: 'text', text: stepText.slice(0, 400) }] });
              messages.push({ role: 'user', parts: [{ type: 'text', text: cutOffNote(cutOff) }] });
              why = `its ${cutOff} call was cut off before the end, so it is asked to send it again, shorter if it can.`;
              continue;
            }
          }
          // Stopped talking before the job is done: say so and go on.
          if (req.mustFinish && nudgesLeft > 0 && !(await req.mustFinish.done())) {
            nudgesLeft -= 1;
            if (stepText) messages.push({ role: 'assistant', parts: [{ type: 'text', text: stepText }] });
            messages.push({ role: 'user', parts: [{ type: 'text', text: req.mustFinish.nudge }] });
            why = 'it stopped before the task was done, so it is told to carry on.';
            continue;
          }
          break;
        }

        const assistantParts: MsgPart[] = [];
        // A call recovered from text replaces that text: sending both would repeat the whole file.
        if (stepText && rawCalls.length > 0) assistantParts.push({ type: 'text', text: stepText });
        for (const c of calls) assistantParts.push({ type: 'toolCall', id: c.id, name: c.name, input: c.input });
        messages.push({ role: 'assistant', parts: assistantParts });

        const resultParts: MsgPart[] = [];
        const outcomes: string[] = [];
        for (const c of calls) {
          toolCalls += 1;
          const ctx = { actor: 'agent' as const, role: req.role, jobId: req.jobId, signal: req.signal, reads, ...(req.sceneId ? { sceneId: req.sceneId } : {}) };
          if (req.readBudget !== undefined && READ_TOOLS.has(c.name) && ++readCount > req.readBudget) {
            resultParts.push({ type: 'toolResult', id: c.id, text: `Read limit reached (${req.readBudget} reads). Do not read more files. Do the task now with what you know.` });
            continue;
          }
          const toolAt = Date.now();
          const r = await deps.registry.invoke(c.name, c.input, ctx);
          outcomes.push(outcomeOf(c, r));
          stepEntry.tools.push({ name: c.name, ok: r.ok, ms: Date.now() - toolAt });
          if (r.ok) note(`Tool ${c.name} done in ${secs(Date.now() - toolAt)}.`, 'debug');
          else note(`Tool ${c.name} failed in ${secs(Date.now() - toolAt)}: ${r.text.replace(/\s+/g, ' ').trim().slice(0, 160)}`, 'warn');
          if (!r.ok) {
            toolFailures += 1;
            if (failures.length < MAX_LOGGED_FAILURES) failures.push(`${c.name}: ${r.text.replace(/\s+/g, ' ').slice(0, 300)}`);
          }
          resultParts.push({ type: 'toolResult', id: c.id, text: r.text });
        }
        const doneNow = req.mustFinish ? await req.mustFinish.done() : undefined;
        why = `${outcomes.length ? outcomes.join('; ') : 'it asked for nothing'}.${doneNow === false ? ' The task is not finished yet, so it goes another round.' : doneNow === true ? ' The work is saved.' : ''}`;
        // Near the step limit with the task not done: say so, so the model saves instead of exploring until it stops.
        const left = maxSteps - steps;
        const warn = req.mustFinish && left > 0 && left <= STEPS_WARNING && !(await req.mustFinish.done());
        // Copilot Auto needs a text part next to the tool results.
        resultParts.push({ type: 'text', text: warn ? `Only ${left} step${left === 1 ? '' : 's'} left. ${req.mustFinish?.nudge ?? ''}`.trim() : RESULTS_NOTE });
        messages.push({ role: 'user', parts: resultParts });
      }
      return { status: status === 'maxSteps' ? 'maxSteps' : 'done', text, steps, toolCalls, toolFailures };
    } catch (err) {
      status = 'error';
      errorText = (err as Error).message;
      throw err;
    } finally {
      const failed = status === 'error' || status === 'maxSteps';
      const rounds = `${steps} round${steps === 1 ? '' : 's'}`;
      if (status === 'maxSteps') note(`Stopped after ${rounds} without finishing.`, 'warn');
      else if (status === 'error') note(/cancel/i.test(errorText ?? '') ? `Cancelled after ${rounds}.` : `Failed after ${rounds}: ${(errorText ?? 'unknown error').replace(/\s+/g, ' ').slice(0, 200)}`, 'warn');
      else note(`Finished in ${secs(Date.now() - t0)}, ${rounds}.`, 'debug');
      row(
        failed ? 'failed' : 'done',
        runReport({
          headline: status === 'maxSteps' ? `Stopped after ${maxSteps} steps without finishing.` : status === 'error' ? `Failed: ${errorText ?? 'unknown error'}` : 'Finished.',
          steps,
          maxSteps,
          toolCalls,
          toolFailures,
          reads: reads.size,
          ...(req.readBudget !== undefined ? { readBudget: req.readBudget } : {}),
          failures,
          durationMs: Date.now() - t0,
          modelMs: stepLog.reduce((n, s) => n + s.modelMs, 0),
          lastText: text,
          runId
        })
      );
      try {
        await deps.store.appendLog(req.jobId, 'agent-runs.jsonl', {
          runId,
          at: startedAt,
          endedAt: clock.iso(),
          role: req.role,
          sceneId: req.sceneId,
          model: { id: req.model.id, vendor: req.model.vendor },
          imageInput: req.model.imageInput ?? null,
          images: req.images?.length ?? 0,
          durationMs: Date.now() - t0,
          stepLog,
          steps,
          toolCalls,
          toolFailures,
          ...(failures.length ? { failures: failures.map((f) => deps.redact(f)) } : {}),
          result: status === 'error' ? 'error' : status,
          error: errorText ? deps.redact(errorText) : undefined,
          contextFiles: ctxFiles,
          toolReads: [...reads],
          lastText: text ? deps.redact(text).slice(0, 600) : undefined
        });
      } catch (logErr) {
        deps.log.warn(`Could not write the run log: ${(logErr as Error).message}`);
      }
    }
  }

  /** A line outside the run's own notes: to the activity stream when there is one, else to the log. */
  private say(req: RunRequest, text: string, level: 'debug' | 'warn'): void {
    const { deps } = this;
    if (deps.onActivity) deps.onActivity(req.jobId, { role: req.role, ...(req.sceneId ? { sceneId: req.sceneId } : {}), text: deps.redact(text), level });
    else deps.log[level](deps.redact(text));
  }

  private async sendWithRetry(
    req: RunRequest,
    messages: Msg[],
    tools: ReturnType<ToolRegistry['specsFor']>,
    progress?: (p: { chars: number; tail: string; ms: number }) => void
  ): Promise<{ text: string; calls: Array<{ id: string; name: string; input: Record<string, unknown> }> }> {
    const sleep = this.deps.sleep ?? defaultSleep;
    for (let attempt = 0; ; attempt++) {
      let text = '';
      let produced = false;
      const calls: Array<{ id: string; name: string; input: Record<string, unknown> }> = [];
      const began = Date.now();
      // Every 2 s while the model works, say how long it has been and what has come back so far.
      const ticker = progress
        ? setInterval(() => progress({ chars: text.length, tail: text.slice(-160).replace(/\s+/g, ' '), ms: Date.now() - began }), 2000)
        : undefined;
      try {
        for await (const ev of this.deps.client.send(req.model, messages, tools, req.signal)) {
          produced = true;
          if (ev.type === 'text') {
            text += ev.value;
            req.onText?.(ev.value);
          } else calls.push({ id: ev.id, name: ev.name, input: ev.input });
        }
        return { text, calls };
      } catch (err) {
        if (req.signal.aborted) throw new ModelError('cancelled', 'cancelled', err);
        // The shape of what was sent (roles, part kinds, call ids; no text), so a refused request can be traced in the log.
        if (!/cancel/i.test((err as Error).message ?? '')) {
          this.say(req, `${req.model.name} refused the request: ${this.deps.redact((err as Error).message)}`, 'warn');
          this.say(req, `What was sent: ${messages.map((m) => `[${m.parts.map((p) => (p.type === 'text' ? 'text' : p.type === 'image' ? 'image' : `:${p.id}`)).join(',')}]`).join(' ')}`, 'debug');
        }
        // A retry after output repeats the streamed text in the chat, so only an empty attempt is retried.
        if (err instanceof ModelError && err.kind === 'provider' && !produced && attempt < BACKOFF_MS.length) {
          this.say(req, `${req.model.name} had an error, trying again in ${secs(BACKOFF_MS[attempt] ?? 1000)}: ${this.deps.redact(err.message)}`, 'warn');
          await sleep(BACKOFF_MS[attempt] ?? 1000, req.signal);
          continue;
        }
        if (err instanceof ModelError) throw err;
        throw new ModelError('unknown', (err as Error).message, err);
      } finally {
        if (ticker) clearInterval(ticker);
      }
    }
  }
}
