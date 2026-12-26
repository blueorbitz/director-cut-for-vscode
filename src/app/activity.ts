// The one place that writes the live activity stream: a line in the Output channel and a line in the job's activity.jsonl.
//   Output:         [jobId/sceneId] text            (an agent run adds its role: [jobId/sceneId] scene-builder: text)
//   activity.jsonl: {"at", "role", "sceneId"?, "text", "level"? (only when not info), "runId"? (agent runs)}
// info is what the user should see. debug is detail (tool timings). warn and error are problems.
import type { Clock } from '../core/clock';
import type { Logger } from '../core/ports';

export type ActivityLevel = 'debug' | 'info' | 'warn' | 'error';

/** What the helper needs. AppContext fits it. */
export interface ActivitySink {
  readonly log: Logger;
  readonly clock: Clock;
  readonly store: { appendLog(jobId: string, file: string, record: unknown): Promise<void> };
  /** Optional. Text is redacted before it is written. */
  readonly redactor?: { redact(text: string): string };
}

/** Roles that are not agent runs: their lines carry no role in the Output channel. */
const PLAIN_ROLES = new Set(['job', 'phase']);

export interface ActivityExtra {
  runId?: string;
}

/** Writes one activity line. Empty text is dropped. Never throws. */
export function activity(sink: ActivitySink, jobId: string, sceneId: string | undefined, role: string, text: string, level: ActivityLevel = 'info', extra: ActivityExtra = {}): void {
  const clean = (sink.redactor ? sink.redactor.redact(text) : text).replace(/\s+/g, ' ').trim();
  if (!clean) return;
  const where = `[${jobId}${sceneId ? `/${sceneId}` : ''}]`;
  sink.log[level](`${where} ${PLAIN_ROLES.has(role) ? '' : `${role}: `}${clean}`);
  const rec = { at: sink.clock.iso(), ...extra, role, ...(sceneId ? { sceneId } : {}), text: clean, ...(level !== 'info' ? { level } : {}) };
  void sink.store.appendLog(jobId, 'activity.jsonl', rec).catch(() => undefined);
}

/** A line about the job as a whole (a user action, a stage), not about one scene. */
export function jobActivity(sink: ActivitySink, jobId: string, text: string, level: ActivityLevel = 'info'): void {
  activity(sink, jobId, undefined, 'job', text, level);
}

/** Seconds for a duration, as "41 s" (one decimal under 10 s). */
export function took(ms: number): string {
  return ms < 10_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms / 1000)} s`;
}

/** Logs a render or recording phase once per label, and a percent only at 25 % steps. Returns the function to call on each update. */
export function phaseThrottle(): (label: string, progress?: number) => string | undefined {
  let lastLabel = '';
  let lastBucket = 0;
  return (label, progress) => {
    const bucket = progress === undefined ? 0 : Math.min(4, Math.floor(progress * 4));
    if (label !== lastLabel) {
      lastLabel = label;
      lastBucket = bucket;
      return label;
    }
    if (bucket > lastBucket) {
      lastBucket = bucket;
      return `${label} (${bucket * 25}%)`;
    }
    return undefined;
  };
}
