// Thinking effort per model. The VS Code model API cannot say whether a model has a thinking option, so the user says it:
// the setting directorsCut.model.reasoning maps "vendor/id" to "off", "low", "medium" or "high". A model with no entry
// gets nothing sent, and a provider that refuses the option is retried without it.
import { visionKey } from './vision';

export type Effort = 'low' | 'medium' | 'high';
export const EFFORT_CHOICES = ['off', 'low', 'medium', 'high'] as const;
export type EffortChoice = (typeof EFFORT_CHOICES)[number];

export function parseReasoning(raw: unknown): Record<string, EffortChoice> {
  const out: Record<string, EffortChoice> = {};
  if (typeof raw === 'object' && raw !== null) {
    for (const [k, v] of Object.entries(raw)) if (/^[^/\s]+\/\S+$/.test(k) && (EFFORT_CHOICES as readonly unknown[]).includes(v)) out[k] = v as EffortChoice;
  }
  return out;
}

/** The effort to send for a model: undefined for "off" or no entry. */
export function reasoningOf(raw: unknown, m: { vendor: string; id: string }): Effort | undefined {
  const v = parseReasoning(raw)[visionKey(m)];
  return v === undefined || v === 'off' ? undefined : v;
}

/** The option names providers use for thinking effort. A provider that does not know them ignores them. */
export function reasoningOptions(effort: Effort | undefined): Record<string, unknown> {
  return effort ? { reasoning_effort: effort, reasoningEffort: effort } : {};
}
