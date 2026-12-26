// T6.1 Storyboard view: edit, add, remove, reorder, Ask AI, Keep or Undo, history.
import { useEffect, useRef, useState } from 'react';
import type { SceneKind } from '../../../src/core/schemas';
import { MAX_LENGTH, MAX_SCENES, MIN_SCENES } from '../../../src/core/schemas';
import type { JobView, ViewToHost } from '../../../src/shared/protocol';
import { nextSceneId, sameScenes, toEditScenes, toScenes, validateScenes } from '../model';
import type { Draft, EditScene, UiAction } from '../model';
import { Btn, Chip, Icon, fmtSeconds } from './common';
import { ProjectRefs, SceneRefs } from './refs';

const KIND_LABEL: Record<SceneKind, string> = {
  record: 'Record (real app)',
  faux: 'Stage (mock UI)',
  card: 'Card (text)'
};

export interface StoryboardViewProps {
  job: JobView;
  draft: Draft | null;
  /** True when the host holds a newer storyboard than the one the draft started from. */
  conflict: boolean;
  dispatch: (a: UiAction) => void;
  post: (m: ViewToHost) => void;
  /** Show validation messages straight away (tests and screenshots). */
  showErrors?: boolean;
}

export function StoryboardView({ job, draft, conflict, dispatch, post, showErrors }: StoryboardViewProps) {
  const sb = job.storyboard;
  const [askText, setAskText] = useState('');
  const [askScene, setAskScene] = useState('');
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const [tried, setTried] = useState(Boolean(showErrors));
  /** The version picked as the first side of a two-version compare (R8.2). */
  const [comparePick, setComparePick] = useState<number | undefined>(undefined);
  const listRef = useRef<HTMLOListElement>(null);
  const askRef = useRef<HTMLInputElement>(null);
  const refocus = useRef<{ id: string; dir: 'up' | 'down' } | null>(null);

  useEffect(() => {
    const target = refocus.current;
    if (!target || !listRef.current) return;
    refocus.current = null;
    const pick = (dir: string) =>
      Array.from(listRef.current?.querySelectorAll<HTMLElement>('[data-move]') ?? []).find((el) => el.getAttribute('data-move') === dir && el.getAttribute('data-scene') === target.id);
    const first = pick(target.dir);
    const second = pick(target.dir === 'up' ? 'down' : 'up');
    const el = first && first.getAttribute('aria-disabled') !== 'true' ? first : second;
    el?.focus();
  });

  if (!sb) {
    return (
      <section className="view" aria-labelledby="view-title">
        <h2 id="view-title">Storyboard</h2>
        <p className="sub">The crew has not written a storyboard yet. It appears here when it is ready.</p>
        <div className="actions">
          <Btn variant="secondary" icon="refresh" onClick={() => post({ t: 'refresh' })}>
            Refresh
          </Btn>
        </div>
      </section>
    );
  }

  const baseline = toEditScenes(sb.scenes);
  const scenes = draft ? draft.scenes : baseline;
  const dirty = Boolean(draft) && !sameScenes(scenes, baseline);
  const locked = job.storyboardLocked;
  const problems = validateScenes(scenes, MIN_SCENES, MAX_SCENES, MAX_LENGTH);
  const shownProblems = tried || dirty;
  const total = dirty ? scenes.reduce((a, s) => a + (Number.isFinite(Number(s.seconds)) ? Number(s.seconds) : 0), 0) : sb.totalSeconds;
  const history = [...job.versions].sort((a, b) => b.version - a.version);
  const pending = job.pendingAiChange;

  const edit = (next: EditScene[]) => {
    if (sameScenes(next, baseline)) dispatch({ t: 'ui/draftDiscard' });
    else dispatch({ t: 'ui/draftEdit', scenes: next, base: sb.version });
  };
  const patch = (id: string, p: Partial<EditScene>) => edit(scenes.map((s) => (s.id === id ? { ...s, ...p } : s)));
  const move = (from: number, to: number, focusId?: string, dir?: 'up' | 'down') => {
    if (to < 0 || to >= scenes.length || from === to) return;
    const next = scenes.slice();
    const [m] = next.splice(from, 1);
    if (!m) return;
    next.splice(to, 0, m);
    if (focusId && dir) refocus.current = { id: focusId, dir };
    edit(next);
  };
  const remove = (id: string) => {
    if (scenes.length <= MIN_SCENES) return;
    edit(scenes.filter((s) => s.id !== id));
  };
  const add = () => {
    if (scenes.length >= MAX_SCENES) return;
    edit([...scenes, { id: nextSceneId(scenes), title: `Scene ${scenes.length + 1}`, kind: 'faux', seconds: '10', narration: '' }]);
  };
  const save = () => {
    setTried(true);
    if (!problems.ok || !draft) return;
    post({ t: 'saveStoryboard', scenes: toScenes(scenes) });
    dispatch({ t: 'ui/draftSaving' });
  };
  const ask = () => {
    const text = askText.trim();
    if (!text) return;
    post(askScene ? { t: 'askAi', text, sceneId: askScene } : { t: 'askAi', text });
    setAskText('');
  };

  return (
    <section className="view" aria-labelledby="view-title">
      <h2 id="view-title">Storyboard</h2>
      <p className="sub" data-testid="storyboard-summary">
        Version {sb.version} by {sb.by === 'user' ? 'you' : 'the crew'} · {scenes.length} scenes · {fmtSeconds(total)}
      </p>
      <p className="estimate" data-testid="estimate">
        Estimate: {sb.estimate.modelCalls} to {sb.estimate.maxModelCalls} model requests, {sb.estimate.recordings} recordings, {sb.estimate.voiceClips} voice clips.
      </p>

      {(job.aiRequestsPending ?? 0) > 0 && job.run.live ? (
        <div className="banner banner-info" role="status" data-testid="ai-working">
          <Icon name="loading" spin />
          <div className="banner-text">
            <strong>The AI is working on your request.</strong> The change shows here when it is done. You can keep editing.
          </div>
          <Btn variant="secondary" icon="debug-stop" onClick={() => post({ t: 'stopAi' })}>
            Stop
          </Btn>
        </div>
      ) : null}
      {(job.aiRequestsPending ?? 0) > 0 && !job.run.live ? (
        <div className="banner banner-warn" role="status" data-testid="ai-waiting">
          <Icon name="history" />
          <div className="banner-text">
            <strong>Your Ask AI request is waiting.</strong> Nothing is running it right now.
          </div>
          <Btn icon="play" onClick={() => post({ t: 'runQueue' })}>
            Run it now
          </Btn>
          <Btn variant="secondary" onClick={() => post({ t: 'stopAi' })}>
            Discard
          </Btn>
        </div>
      ) : null}

      {conflict ? (
        <div className="banner banner-warn" role="alert">
          <Icon name="warning" />
          <div className="banner-text">
            <strong>Storyboard changed.</strong> Reload? Your unsaved edits would be replaced.
          </div>
          <Btn variant="secondary" onClick={() => dispatch({ t: 'ui/draftKeep', base: sb.version })}>
            Keep my edits
          </Btn>
          <Btn onClick={() => dispatch({ t: 'ui/draftDiscard' })}>Reload</Btn>
        </div>
      ) : null}

      {locked ? (
        <div className="banner banner-info">
          <Icon name="lock" />
          <div className="banner-text">The storyboard is locked while the final cut renders.</div>
        </div>
      ) : null}

      {pending ? (
        <div className="card card-warn" role="group" aria-labelledby="ai-title">
          <h3 id="ai-title">
            The crew changed the storyboard (v{pending.fromVersion} to v{pending.toVersion})
          </h3>
          <p>{pending.summary}</p>
          <div className="diff">
            {pending.removed.map((t, i) => (
              <div key={`r${i}`} className="diff-r">
                <span className="sr-only">Removed: </span>- {t}
              </div>
            ))}
            {pending.added.map((t, i) => (
              <div key={`a${i}`} className="diff-a">
                <span className="sr-only">Added: </span>+ {t}
              </div>
            ))}
            {pending.changed.map((t, i) => (
              <div key={`c${i}`} className="diff-c">
                <span className="sr-only">Changed: </span>~ {t}
              </div>
            ))}
            {pending.removed.length + pending.added.length + pending.changed.length === 0 ? <div className="diff-c">No scene changes.</div> : null}
          </div>
          <div className="actions">
            <Btn onClick={() => post({ t: 'keepAiChange' })}>Keep</Btn>
            <Btn variant="secondary" onClick={() => post({ t: 'undoAiChange' })}>
              Undo
            </Btn>
          </div>
        </div>
      ) : null}

      <div className="toolbar">
        <Btn variant="secondary" icon="refresh" onClick={() => post({ t: 'refresh' })}>
          Refresh
        </Btn>
        <Btn variant="secondary" icon="json" onClick={() => post({ t: 'openStoryboardJson' })}>
          Open as JSON
        </Btn>
      </div>

      <div className="ask" role="group" aria-label="Ask AI to change the storyboard">
        <select aria-label="Ask AI about" value={askScene} disabled={locked} onChange={(e) => setAskScene(e.target.value)}>
          <option value="">Whole storyboard</option>
          {scenes.map((s, i) => (
            <option key={s.id} value={s.id}>
              Scene {i + 1}: {s.title || 'untitled'}
            </option>
          ))}
        </select>
        <input
          ref={askRef}
          type="text"
          aria-label="What should the AI change?"
          placeholder="Ask AI to change the storyboard..."
          value={askText}
          disabled={locked}
          onChange={(e) => setAskText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') ask();
          }}
        />
        <Btn icon="sparkle" disabled={locked || !askText.trim()} title={locked ? 'Locked while rendering' : !askText.trim() ? 'Type what to change first' : undefined} onClick={ask}>
          Ask AI
        </Btn>
      </div>

      <ProjectRefs job={job} locked={locked} post={post} />

      {problems.list && shownProblems ? (
        <div className="field-error" role="alert">
          <Icon name="error" /> {problems.list}
        </div>
      ) : null}

      <ol className="scene-edit-list" ref={listRef}>
        {scenes.map((s, i) => {
          const p = problems.byScene[s.id];
          const n = i + 1;
          const view = sb.scenes.find((v) => v.id === s.id);
          return (
            <li
              key={s.id}
              className={`scene-edit${dropIndex === i && dragIndex !== null && dragIndex !== i ? ' drop' : ''}${dragIndex === i ? ' dragging' : ''}`}
              data-scene-id={s.id}
              onDragOver={(e) => {
                if (dragIndex === null) return;
                e.preventDefault();
                setDropIndex(i);
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragIndex !== null) move(dragIndex, i);
                setDragIndex(null);
                setDropIndex(null);
              }}
              onKeyDown={(e) => {
                if (!e.altKey || locked) return;
                if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  move(i, i - 1, s.id, 'up');
                } else if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  move(i, i + 1, s.id, 'down');
                }
              }}
            >
              <div className="scene-num">
                <span
                  className="drag-handle"
                  draggable={!locked}
                  aria-hidden="true"
                  title="Drag to reorder. Keyboard: use the Move up and Move down buttons."
                  onDragStart={(e) => {
                    setDragIndex(i);
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', s.id);
                  }}
                  onDragEnd={() => {
                    setDragIndex(null);
                    setDropIndex(null);
                  }}
                >
                  <Icon name="gripper" />
                </span>
                <span>{n}</span>
              </div>
              <div className="scene-fields">
                <div className="scene-row1">
                  <input
                    type="text"
                    className="scene-title"
                    aria-label={`Scene ${n} title`}
                    aria-invalid={shownProblems && Boolean(p?.title)}
                    value={s.title}
                    disabled={locked}
                    onChange={(e) => patch(s.id, { title: e.target.value })}
                  />
                  <select aria-label={`Scene ${n} kind`} value={s.kind} disabled={locked} onChange={(e) => patch(s.id, { kind: e.target.value as SceneKind })}>
                    {(Object.keys(KIND_LABEL) as SceneKind[]).map((k) => (
                      <option key={k} value={k}>
                        {KIND_LABEL[k]}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    className="scene-seconds"
                    aria-label={`Scene ${n} seconds`}
                    aria-invalid={shownProblems && Boolean(p?.seconds)}
                    min={1}
                    max={MAX_LENGTH}
                    value={s.seconds}
                    disabled={locked}
                    onChange={(e) => patch(s.id, { seconds: e.target.value })}
                  />
                  {s.roadmap || view?.roadmap ? <Chip tone="info" icon="milestone">Roadmap</Chip> : null}
                </div>
                <textarea
                  rows={2}
                  aria-label={`Scene ${n} narration`}
                  placeholder="What the voice says in this scene"
                  value={s.narration}
                  disabled={locked}
                  onChange={(e) => patch(s.id, { narration: e.target.value })}
                />
                <SceneRefs job={job} sceneId={s.id} number={n} locked={locked} post={post} saved={Boolean(view)} />
                {shownProblems && p?.title ? (
                  <div className="field-error" role="alert">
                    <Icon name="error" /> Scene {n}: {p.title}
                  </div>
                ) : null}
                {shownProblems && p?.seconds ? (
                  <div className="field-error" role="alert">
                    <Icon name="error" /> Scene {n}: {p.seconds}
                  </div>
                ) : null}
              </div>
              <div className="scene-actions">
                <Btn
                  variant="secondary"
                  icon="sparkle"
                  label={`Ask AI about scene ${n}`}
                  disabled={locked}
                  onClick={() => {
                    setAskScene(s.id);
                    askRef.current?.focus();
                  }}
                />
                <Btn data={{ 'data-move': 'up', 'data-scene': s.id }} variant="secondary" icon="arrow-up" label={`Move scene ${n} up`} disabled={locked || i === 0} onClick={() => move(i, i - 1, s.id, 'up')} />
                <Btn
                  data={{ 'data-move': 'down', 'data-scene': s.id }}
                  variant="secondary"
                  icon="arrow-down"
                  label={`Move scene ${n} down`}
                  disabled={locked || i === scenes.length - 1}
                  onClick={() => move(i, i + 1, s.id, 'down')}
                />
                <Btn
                  variant="danger"
                  icon="trash"
                  label={`Remove scene ${n}`}
                  disabled={locked || scenes.length <= MIN_SCENES}
                  title={scenes.length <= MIN_SCENES ? `A storyboard needs at least ${MIN_SCENES} scenes` : undefined}
                  onClick={() => remove(s.id)}
                />
              </div>
            </li>
          );
        })}
      </ol>

      <div className="actions">
        <Btn variant="secondary" icon="add" disabled={locked || scenes.length >= MAX_SCENES} title={scenes.length >= MAX_SCENES ? `At most ${MAX_SCENES} scenes` : undefined} onClick={add}>
          Add scene
        </Btn>
        {dirty ? (
          <>
            <Btn disabled={draft?.saving} onClick={save}>
              Save storyboard
            </Btn>
            <Btn variant="secondary" onClick={() => dispatch({ t: 'ui/draftDiscard' })}>
              Discard edits
            </Btn>
            <span className="hint">You have unsaved edits.</span>
          </>
        ) : null}
        <span className="spacer" />
        <Btn
          disabled={!job.canConfirm || dirty || locked}
          title={dirty ? 'Save your edits first' : locked ? 'Locked while rendering' : !job.canConfirm ? 'Nothing to confirm right now' : undefined}
          onClick={() => post({ t: 'confirm' })}
        >
          Confirm storyboard
        </Btn>
      </div>

      <h3>History</h3>
      {history.length === 0 ? (
        <p className="hint">No earlier versions yet.</p>
      ) : (
        <ul className="history">
          {history.map((v) => {
            const current = v.version === sb.version;
            return (
              <li key={v.version}>
                <div className="history-main">
                  <strong>v{v.version}</strong> {current ? <Chip tone="ok">Current</Chip> : null}
                  <span className="hint">
                    {' '}
                    by {v.by === 'user' ? 'you' : 'the crew'} · <time dateTime={v.at}>{v.at.slice(0, 16).replace('T', ' ')}</time>
                  </span>
                  <div>{v.summary}</div>
                </div>
                <div className="history-actions">
                  <Btn variant="secondary" label={`Compare v${v.version} with the current version`} disabled={current} onClick={() => post({ t: 'compareStoryboards', a: v.version, b: sb.version })}>
                    Compare
                  </Btn>
                  {comparePick === undefined ? (
                    <Btn variant="secondary" label={`Select v${v.version} to compare with another version`} onClick={() => setComparePick(v.version)}>
                      Select to compare
                    </Btn>
                  ) : comparePick === v.version ? (
                    <Btn variant="secondary" label={`Clear the compare selection v${v.version}`} onClick={() => setComparePick(undefined)}>
                      Clear selection
                    </Btn>
                  ) : (
                    <Btn
                      variant="secondary"
                      label={`Compare v${v.version} with v${comparePick}`}
                      onClick={() => {
                        post({ t: 'compareStoryboards', a: Math.min(comparePick, v.version), b: Math.max(comparePick, v.version) });
                        setComparePick(undefined);
                      }}
                    >
                      Compare with v{comparePick}
                    </Btn>
                  )}
                  <Btn
                    variant="secondary"
                    label={`Go back to version ${v.version}`}
                    disabled={current || locked || dirty}
                    title={dirty ? 'Save or discard your edits first' : locked ? 'Locked while rendering' : undefined}
                    onClick={() => post({ t: 'restoreStoryboard', version: v.version })}
                  >
                    Go back to this
                  </Btn>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
