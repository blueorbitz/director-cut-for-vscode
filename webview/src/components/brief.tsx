// T4.4 Brief view: the form for every field in R3.2.
import { useEffect, useRef, useState } from 'react';
import type { Brief, Look, RunMode, SourceType, VoiceProvider } from '../../../src/core/schemas';
import { MAX_LENGTH, MIN_LENGTH } from '../../../src/core/schemas';
import type { JobView, ViewToHost } from '../../../src/shared/protocol';
import { Btn, Field } from './common';

export interface BriefForm {
  text: string;
  sourceType: SourceType;
  sourceValue: string;
  look: Look;
  length: string;
  audience: string;
  tone: string;
  brandName: string;
  brandColor: string;
  brandLogo: string;
  runMode: '' | RunMode;
  runValue: string;
  readyWhen: string;
  login: boolean;
  authSite: string;
  voice: '' | VoiceProvider;
}

export const LOOK_OPTIONS: { value: Look; label: string }[] = [
  { value: 'auto', label: 'Auto: real product first' },
  { value: 'real', label: 'Real recording' },
  { value: 'faux', label: 'Staged screens' },
  { value: 'explainer', label: 'Text explainer' }
];
const SOURCE_OPTIONS: { value: SourceType; label: string }[] = [
  { value: 'none', label: 'No source, just my description' },
  { value: 'folder', label: 'A folder (this workspace or another)' },
  { value: 'gitRange', label: 'A git range' },
  { value: 'url', label: 'A URL' }
];
const RUN_OPTIONS: { value: '' | RunMode; label: string }[] = [
  { value: '', label: 'No app to run' },
  { value: 'task', label: 'Start it for me: a VS Code task' },
  { value: 'launch', label: 'Start it for me: a launch configuration' },
  { value: 'url', label: 'I already run it: a URL' }
];
const VOICE_OPTIONS: { value: '' | VoiceProvider; label: string }[] = [
  { value: '', label: 'Default from settings' },
  { value: 'piper', label: 'Piper (local, free)' },
  { value: 'openai', label: 'Cloud: OpenAI TTS' },
  { value: 'elevenlabs', label: 'Cloud: ElevenLabs' },
  { value: 'none', label: 'Captions only, no voice' }
];

const SOURCE_VALUE_LABEL: Record<SourceType, string> = {
  none: '',
  folder: 'Folder path',
  gitRange: 'Git range (for example main..feature/checkout)',
  url: 'Address (URL)'
};
const RUN_VALUE_LABEL: Record<RunMode, string> = {
  task: 'Task label (for example npm: dev)',
  launch: 'Launch configuration name',
  url: 'Address of the running app'
};

export function toForm(b: Brief): BriefForm {
  const run = b.run;
  return {
    text: b.text,
    sourceType: b.source.type,
    sourceValue: b.source.value,
    look: b.look,
    length: String(b.lengthSeconds),
    audience: b.audience,
    tone: b.tone,
    brandName: b.brand.name,
    brandColor: b.brand.color || '#2563eb',
    brandLogo: b.brand.logo,
    runMode: run?.mode ?? '',
    runValue: run ? (run.mode === 'task' ? (run.task ?? '') : run.mode === 'launch' ? (run.launch ?? '') : (run.url ?? '')) : '',
    readyWhen: run?.readyWhen ?? '',
    login: Boolean(b.authSite),
    authSite: b.authSite ?? '',
    voice: b.voice?.provider ?? ''
  };
}

export type BriefErrors = Partial<Record<'text' | 'sourceValue' | 'length' | 'runValue' | 'authSite' | 'brandColor', string>>;

function isHttp(v: string): boolean {
  try {
    const u = new URL(v);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

export function validateForm(f: BriefForm): BriefErrors {
  const e: BriefErrors = {};
  if (!f.text.trim()) e.text = 'Describe what the video should show.';
  if (f.sourceType !== 'none' && !f.sourceValue.trim()) e.sourceValue = 'This source type needs a value.';
  if (f.sourceType === 'url' && f.sourceValue.trim() && !isHttp(f.sourceValue.trim())) e.sourceValue = 'Enter a full address that starts with http:// or https://.';
  const n = Number(f.length);
  if (f.length.trim() === '' || !Number.isInteger(n)) e.length = 'Length must be a whole number of seconds.';
  else if (n < MIN_LENGTH || n > MAX_LENGTH) e.length = `Length must be from ${MIN_LENGTH} to ${MAX_LENGTH} seconds.`;
  if (f.runMode !== '' && !f.runValue.trim()) e.runValue = 'Tell the crew how to start or reach the app.';
  if (f.runMode === 'url' && f.runValue.trim() && !isHttp(f.runValue.trim())) e.runValue = 'Enter a full address that starts with http:// or https://.';
  if (f.login && !isHttp(f.authSite.trim())) e.authSite = 'Enter the site address you sign in to (http:// or https://).';
  if (f.brandColor && !/^#[0-9a-fA-F]{6}$/.test(f.brandColor)) e.brandColor = 'Use a color like #2563eb.';
  return e;
}

/** Builds the brief to save, keeping fields the form does not show (source range, timeouts, voice name). */
export function toBrief(f: BriefForm, base: Brief): Brief {
  const brief: Brief = {
    text: f.text,
    source: { type: f.sourceType, value: f.sourceType === 'none' ? '' : f.sourceValue.trim() },
    look: f.look,
    lengthSeconds: Number(f.length),
    audience: f.audience,
    tone: f.tone,
    brand: { name: f.brandName, color: f.brandColor, logo: f.brandLogo }
  };
  if (f.sourceType === 'gitRange' && base.source.range) brief.source.range = base.source.range;
  if (f.runMode !== '') {
    const v = f.runValue.trim();
    brief.run = { mode: f.runMode };
    if (f.runMode === 'task') brief.run.task = v;
    else if (f.runMode === 'launch') brief.run.launch = v;
    else brief.run.url = v;
    if (f.readyWhen.trim()) brief.run.readyWhen = f.readyWhen.trim();
    if (base.run?.timeoutSeconds !== undefined) brief.run.timeoutSeconds = base.run.timeoutSeconds;
  }
  if (f.login) brief.authSite = f.authSite.trim();
  if (f.voice !== '') {
    brief.voice = { provider: f.voice };
    if (base.voice?.voice && base.voice.provider === f.voice) brief.voice.voice = base.voice.voice;
  }
  return brief;
}

export interface BriefViewProps {
  job: JobView;
  post: (m: ViewToHost) => void;
  /** Called with the form while it differs from the saved brief, null when it matches. */
  onDraft?: (form: BriefForm | null) => void;
  initialForm?: BriefForm;
  /** Show errors before the first save attempt (used by tests and screenshots). */
  showErrors?: boolean;
}

export function BriefView({ job, post, onDraft, initialForm, showErrors }: BriefViewProps) {
  const baseline = toForm(job.brief);
  const baseKey = JSON.stringify(baseline);
  const [form, setForm] = useState<BriefForm>(initialForm ?? baseline);
  const [tried, setTried] = useState(Boolean(showErrors));
  const lastBase = useRef(baseKey);

  // A new brief from the host replaces the form only when there are no unsaved edits.
  useEffect(() => {
    if (lastBase.current === baseKey) return;
    const wasClean = JSON.stringify(form) === lastBase.current;
    lastBase.current = baseKey;
    if (wasClean) setForm(baseline);
  }, [baseKey]);

  const dirty = JSON.stringify(form) !== baseKey;
  useEffect(() => {
    onDraft?.(dirty ? form : null);
  }, [dirty, JSON.stringify(form)]);

  const errors = validateForm(form);
  const shown = (k: keyof BriefErrors): string | undefined => (tried ? errors[k] : undefined);
  const set = <K extends keyof BriefForm>(k: K, v: BriefForm[K]) => setForm((f) => ({ ...f, [k]: v }));
  const invalid = Object.keys(errors).length > 0;
  // A draft job (the full New Video form) starts only when the saved brief is valid and the user presses Start.
  const draft = job.status === 'draft';
  const savedValid = Object.keys(validateForm(baseline)).length === 0;
  void savedValid;
  // Start saves and starts in one click. It shows Starting... at once, until the job leaves draft or the host answers.
  const [starting, setStarting] = useState(false);
  const status = job.status;
  const startStatus = useRef(status);
  useEffect(() => {
    if (status !== startStatus.current) setStarting(false);
    startStatus.current = status;
  }, [status]);
  useEffect(() => {
    if (!starting) return;
    const t = setTimeout(() => setStarting(false), 20000);
    return () => clearTimeout(t);
  }, [starting]);
  const canStart = draft && !invalid && !starting;
  const startWhy = starting ? 'Starting the crew...' : 'Fill in what the video should show first.';
  const start = () => {
    setTried(true);
    if (invalid) return;
    setStarting(true);
    post({ t: 'startUnderstanding', brief: toBrief(form, job.brief) });
  };

  const save = () => {
    setTried(true);
    if (invalid) return;
    post({ t: 'saveBrief', brief: toBrief(form, job.brief) });
  };

  return (
    <section className="view" aria-labelledby="view-title">
      <h2 id="view-title">Brief</h2>
      <p className="sub">Tell the crew what the video should show. You can change this later and the crew will update the storyboard.</p>
      <form
        className="form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <Field id="b-text" label="What should the video show?" error={shown('text')}>
          <textarea id="b-text" rows={4} value={form.text} aria-required="true" aria-invalid={Boolean(shown('text'))} onChange={(e) => set('text', e.target.value)} />
        </Field>
        <div className="grid2">
          <Field id="b-source" label="Source">
            <select id="b-source" value={form.sourceType} onChange={(e) => set('sourceType', e.target.value as SourceType)}>
              {SOURCE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </Field>
          {form.sourceType !== 'none' ? (
            <Field id="b-source-value" label={SOURCE_VALUE_LABEL[form.sourceType]} error={shown('sourceValue')}>
              <input id="b-source-value" type="text" value={form.sourceValue} aria-invalid={Boolean(shown('sourceValue'))} onChange={(e) => set('sourceValue', e.target.value)} />
            </Field>
          ) : null}
        </div>
        <div className="grid2">
          <Field id="b-look" label="Look">
            <select id="b-look" value={form.look} onChange={(e) => set('look', e.target.value as Look)}>
              {LOOK_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </Field>
          <Field id="b-length" label="Length in seconds" hint={`From ${MIN_LENGTH} to ${MAX_LENGTH}.`} error={shown('length')}>
            <input
              id="b-length"
              type="number"
              inputMode="numeric"
              min={MIN_LENGTH}
              max={MAX_LENGTH}
              step={1}
              value={form.length}
              aria-invalid={Boolean(shown('length'))}
              aria-describedby="b-length-hint"
              onChange={(e) => set('length', e.target.value)}
            />
          </Field>
        </div>
        <div className="grid2">
          <Field id="b-run" label="How to run the app">
            <select id="b-run" value={form.runMode} onChange={(e) => set('runMode', e.target.value as '' | RunMode)}>
              {RUN_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </Field>
          {form.runMode !== '' ? (
            <Field id="b-run-value" label={RUN_VALUE_LABEL[form.runMode]} error={shown('runValue')}>
              <input id="b-run-value" type="text" value={form.runValue} aria-invalid={Boolean(shown('runValue'))} onChange={(e) => set('runValue', e.target.value)} />
            </Field>
          ) : null}
        </div>
        <div className="grid2">
          <div className="field">
            <label className="check" htmlFor="b-login">
              <input id="b-login" type="checkbox" checked={form.login} onChange={(e) => set('login', e.target.checked)} />
              Login needed: sign in once and keep the session
            </label>
          </div>
          {form.login ? (
            <Field id="b-auth" label="Site you sign in to" error={shown('authSite')}>
              <input id="b-auth" type="text" value={form.authSite} aria-invalid={Boolean(shown('authSite'))} onChange={(e) => set('authSite', e.target.value)} />
            </Field>
          ) : null}
        </div>
        <details className="more">
          <summary>More options</summary>
          <div className="grid2">
            <Field id="b-audience" label="Audience">
              <input id="b-audience" type="text" value={form.audience} onChange={(e) => set('audience', e.target.value)} />
            </Field>
            <Field id="b-tone" label="Tone">
              <input id="b-tone" type="text" value={form.tone} onChange={(e) => set('tone', e.target.value)} />
            </Field>
            <Field id="b-brand" label="Brand name">
              <input id="b-brand" type="text" value={form.brandName} onChange={(e) => set('brandName', e.target.value)} />
            </Field>
            <Field id="b-color" label="Brand color" error={shown('brandColor')}>
              <input id="b-color" type="text" value={form.brandColor} aria-invalid={Boolean(shown('brandColor'))} onChange={(e) => set('brandColor', e.target.value)} />
            </Field>
            <Field id="b-logo" label="Logo file (path in the project)">
              <input id="b-logo" type="text" value={form.brandLogo} onChange={(e) => set('brandLogo', e.target.value)} />
            </Field>
            <Field id="b-voice" label="Voice">
              <select id="b-voice" value={form.voice} onChange={(e) => set('voice', e.target.value as '' | VoiceProvider)}>
                {VOICE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </Field>
            {form.runMode !== '' ? (
              <Field id="b-ready" label="Ready when this address answers (optional)">
                <input id="b-ready" type="text" value={form.readyWhen} onChange={(e) => set('readyWhen', e.target.value)} />
              </Field>
            ) : null}
          </div>
        </details>
        {tried && invalid ? (
          <div className="field-error" role="alert">
            Fix the highlighted fields before saving.
          </div>
        ) : null}
        <div className="actions">
          {draft ? (
            <>
              <Btn disabled={starting} title={canStart ? undefined : startWhy} onClick={start}>
                {starting ? 'Starting...' : 'Start'}
              </Btn>
              <Btn variant="secondary" disabled={starting} onClick={save}>
                Save brief
              </Btn>
              <span className="hint" role="status">{starting ? 'Saving the brief and starting the crew...' : canStart ? 'Start saves the brief and lets the crew write a storyboard.' : dirty ? 'You have unsaved changes.' : startWhy}</span>
            </>
          ) : job.status === 'failed' || job.status === 'cancelled' ? (
            <>
              <Btn
                disabled={starting}
                onClick={() => {
                  setTried(true);
                  if (invalid) return;
                  setStarting(true);
                  post({ t: 'retry', brief: toBrief(form, job.brief) });
                }}
              >
                {starting ? 'Starting...' : 'Save and try again'}
              </Btn>
              <Btn variant="secondary" disabled={starting} onClick={save}>
                Save brief
              </Btn>
              <span className="hint" role="status">{starting ? 'Saving the brief and starting the crew again...' : 'Change the brief or the model, then try again.'}</span>
            </>
          ) : (
            <>
              <Btn onClick={save}>Save brief</Btn>
              <span className="hint">{dirty ? 'You have unsaved changes.' : 'The crew gets the change and updates the storyboard.'}</span>
            </>
          )}
        </div>
      </form>
    </section>
  );
}
