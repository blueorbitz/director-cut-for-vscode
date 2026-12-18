// T7.13 Scenes view: scene list, player, review actions, narration, progress.
import { useState } from 'react';
import type { SceneStatus } from '../../../src/core/schemas';
import type { JobView, SceneView, ViewToHost } from '../../../src/shared/protocol';
import { Btn, Chip, Icon, Progress } from './common';
import type { ChipTone } from './common';

type Post = (m: ViewToHost) => void;

export const SCENE_STATUS: Record<SceneStatus, { label: string; tone: ChipTone; icon: string }> = {
  pending: { label: 'Waiting', tone: 'mute', icon: 'circle-outline' },
  building: { label: 'Building', tone: 'info', icon: 'sync' },
  ready: { label: 'Ready to review', tone: 'warn', icon: 'eye' },
  accepted: { label: 'Accepted', tone: 'ok', icon: 'pass' },
  failed: { label: 'Failed', tone: 'err', icon: 'error' }
};

export function pickScene(job: JobView, wanted?: string): SceneView | undefined {
  const list = job.storyboard?.scenes ?? [];
  return (
    list.find((s) => s.id === wanted) ??
    list.find((s) => s.active) ??
    list.find((s) => s.id === job.run.sceneId) ??
    list.find((s) => s.status === 'failed') ??
    list.find((s) => s.status === 'ready') ??
    list[0]
  );
}

export interface ScenesViewProps {
  job: JobView;
  selected?: string | undefined;
  onSelect: (id: string) => void;
  post: Post;
}

/** Build all is offered while scenes are left to build, or the run is paused or held. Not while the crew is only waiting on a gate. */
/** What waits in the queue for a scene. */
export const QUEUED_LABEL: Record<'feedback' | 'rebuild' | 'narration', string> = {
  feedback: 'Feedback queued',
  rebuild: 'Rebuild queued',
  narration: 'Voice queued'
};

export function canBuildAll(job: JobView): boolean {
  if (job.run.keepGoing) return false;
  if (!['building', 'paused', 'scenes_review', 'failed'].includes(job.status)) return false;
  const scenes = job.storyboard?.scenes ?? [];
  return scenes.some((s) => s.status === 'pending' || s.status === 'failed' || (s.status === 'building' && job.run.paused));
}

export function ScenesView({ job, selected, onSelect, post }: ScenesViewProps) {
  const scenes = job.storyboard?.scenes ?? [];
  const current = pickScene(job, selected);
  const run = job.run;
  const ready = scenes.filter((s) => s.status === 'accepted').length;

  return (
    <section className="view" aria-labelledby="view-title">
      <h2 id="view-title">Scenes</h2>
      <p className="sub">
        {scenes.length === 0 ? 'No scenes yet.' : `${ready} of ${scenes.length} accepted.`}
        {run.live ? (run.paused ? ' Paused. The current scene finishes first.' : ' Building. You can pause after the current scene.') : ''}
      </p>

      {canBuildAll(job) ? (
        <div className="run-controls" role="group" aria-label="Build all">
          <Btn icon="run-all" onClick={() => post({ t: 'buildAll' })}>
            Build all scenes without stopping
          </Btn>
          <span className="hint">{run.keepGoing ? 'On: a model problem is retried by itself.' : 'Builds every scene that is not built yet, and retries a model problem by itself.'}</span>
        </div>
      ) : null}

      {run.live || run.paused ? (
        <div className="run-controls" role="group" aria-label="Build controls">
          {run.live ? (
            <>
              <div className="run-progress">
                <div className="hint">{run.label ?? (run.paused ? 'Paused' : 'Working')}</div>
                <Progress value={run.progress} label={run.label ?? 'Build progress'} />
              </div>
              {run.paused ? (
                <Btn icon="debug-continue" onClick={() => post({ t: 'resume' })}>
                  Resume
                </Btn>
              ) : (
                <Btn variant="secondary" icon="debug-pause" onClick={() => post({ t: 'pause' })}>
                  Pause
                </Btn>
              )}
              <Btn variant="danger" icon="debug-stop" onClick={() => post({ t: 'cancel' })}>
                Cancel
              </Btn>
            </>
          ) : null}
        </div>
      ) : null}

      {scenes.length === 0 || !current ? (
        <p className="hint">Confirm the storyboard to start building scenes.</p>
      ) : (
        <div className="scenes-layout">
          <div className="scene-main">
            <SceneDetail key={current.id} scene={current} index={scenes.indexOf(current) + 1} job={job} post={post} />
          </div>
          <aside className="scene-side" aria-label="Scene list">
            <h3>All scenes</h3>
            <ul className="scene-list">
              {scenes.map((s, i) => {
                const st = SCENE_STATUS[s.status];
                const sel = s.id === current.id;
                return (
                  <li key={s.id}>
                    <button
                      type="button"
                      className={`scene-pick${sel ? ' selected' : ''}`}
                      aria-current={sel ? 'true' : undefined}
                      onClick={() => onSelect(s.id)}
                    >
                      <span className="scene-pick-num">{i + 1}</span>
                      <span className="scene-pick-title">{s.title}</span>
                      <Chip tone={st.tone} icon={st.icon}>
                        {st.label}
                      </Chip>
                      {s.queued ? (
                        <Chip tone="info" icon="history">
                          {QUEUED_LABEL[s.queued]}
                        </Chip>
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          </aside>
        </div>
      )}
    </section>
  );
}

function SceneDetail({ scene, index, job, post }: { scene: SceneView; index: number; job: JobView; post: Post }) {
  const st = SCENE_STATUS[scene.status];
  const [feedback, setFeedback] = useState('');
  const [narration, setNarration] = useState(scene.narration);
  const versions = [...scene.versions].sort((a, b) => b - a);
  // The host sends the URIs of the selected version (selectedVersion), or of the latest one.
  const hostVersion = scene.selectedVersion ?? scene.version;
  const [shownVersion, setShownVersion] = useState(hostVersion);
  const [cmpA, setCmpA] = useState(versions[1] ?? versions[0] ?? 0);
  const [cmpB, setCmpB] = useState(versions[0] ?? 0);
  // Follow the host when it sends new narration, a newer version or another selection.
  const [seen, setSeen] = useState({ narration: scene.narration, version: hostVersion });
  if (seen.narration !== scene.narration || seen.version !== hostVersion) {
    setSeen({ narration: scene.narration, version: hostVersion });
    setNarration(scene.narration);
    setShownVersion(hostVersion);
  }
  const active = Boolean(scene.active) || (job.run.live && job.run.sceneId === scene.id);
  const hasMedia = Boolean(scene.previewUri || scene.stillUri);
  const narrationChanged = narration.trim() !== scene.narration.trim() && narration.trim() !== '';
  const locked = job.storyboardLocked;

  return (
    <div className="scene-detail">
      <div className="scene-head">
        <h3>
          Scene {index}: {scene.title}
        </h3>
        <Chip tone={st.tone} icon={st.icon}>
          {st.label}
        </Chip>
        {scene.queued ? (
          <Chip tone="info" icon="history">
            {QUEUED_LABEL[scene.queued]}
          </Chip>
        ) : null}
        {scene.roadmap ? (
          <Chip tone="info" icon="milestone">
            Roadmap
          </Chip>
        ) : null}
      </div>

      {active ? (
        <div className="scene-progress">
          <div className="hint">{job.run.label ?? 'Building this scene'}</div>
          <Progress value={job.run.progress} label={`Progress for scene ${index}`} />
        </div>
      ) : null}

      {scene.status === 'failed' ? (
        <div className="banner banner-err" role="alert">
          <Icon name="error" />
          <div className="banner-text">
            <strong>This scene failed.</strong> {scene.error ?? 'No details were recorded.'}
          </div>
          <Btn onClick={() => post({ t: 'rebuild', sceneId: scene.id })} disabled={locked}>
            Rebuild
          </Btn>
        </div>
      ) : null}

      <div className="player">
        {scene.previewUri ? (
          <video controls controlsList="nofullscreen" preload="metadata" poster={scene.stillUri} src={scene.previewUri} aria-label={`Preview of scene ${index}`}>
            {scene.captionsUri ? <track kind="captions" src={scene.captionsUri} srcLang="en" label="Captions" default /> : null}
          </video>
        ) : scene.stillUri ? (
          <img src={scene.stillUri} alt={`Still frame of scene ${index}`} />
        ) : (
          <div className="player-empty">
            <Icon name={scene.status === 'building' ? 'loading' : 'device-camera-video'} spin={scene.status === 'building'} />
            <span>{hasMedia ? '' : scene.status === 'building' ? 'Building this scene...' : 'No preview yet.'}</span>
          </div>
        )}
        {scene.previewUri ? (
          <button type="button" className="player-expand" title="Full screen preview" aria-label="Full screen preview" onClick={() => post({ t: 'openPreviewLarge', sceneId: scene.id })}>
            <Icon name="screen-full" />
          </button>
        ) : null}
        {scene.audioUri && !scene.previewUri ? <audio controls src={scene.audioUri} aria-label={`Voice for scene ${index}`} /> : null}
      </div>

      <div className="toolbar">
        {versions.length > 0 ? (
          <label className="inline">
            Version
            <select
              aria-label="Version"
              value={shownVersion}
              onChange={(e) => {
                const v = Number(e.target.value);
                setShownVersion(v);
                post({ t: 'selectVersion', sceneId: scene.id, version: v });
              }}
            >
              {versions.map((v) => (
                <option key={v} value={v}>
                  {`v${v}${v === scene.version ? ' (latest)' : ''}${v === scene.acceptedVersion ? ' (accepted)' : ''}`}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <span className="spacer" />
        {scene.status === 'accepted' ? (
          <Btn variant="secondary" icon="discard" disabled={locked} onClick={() => post({ t: 'unaccept', sceneId: scene.id })}>
            Undo accept
          </Btn>
        ) : (
          <Btn
            icon="check"
            disabled={scene.status !== 'ready' || locked}
            title={scene.status !== 'ready' ? 'You can accept a scene once it is ready' : undefined}
            onClick={() => post({ t: 'accept', sceneId: scene.id })}
          >
            Accept
          </Btn>
        )}
        <Btn variant="secondary" icon="debug-restart" disabled={scene.status === 'building' || locked} onClick={() => post({ t: 'rebuild', sceneId: scene.id })}>
          Rebuild
        </Btn>
        <Btn variant="secondary" icon="go-to-file" onClick={() => post({ t: 'openSceneFile', sceneId: scene.id })}>
          Open Scene.tsx
        </Btn>
      </div>

      <div className="field">
        <label htmlFor={`fb-${scene.id}`}>Feedback for this scene</label>
        <textarea id={`fb-${scene.id}`} rows={2} placeholder="For example: slow the cursor down and zoom into the card form" value={feedback} onChange={(e) => setFeedback(e.target.value)} />
        <div className="actions">
          <Btn
            variant="secondary"
            icon="comment"
            disabled={!feedback.trim() || locked}
            title={!feedback.trim() ? 'Write some feedback first' : undefined}
            onClick={() => {
              post({ t: 'feedback', sceneId: scene.id, text: feedback.trim() });
              setFeedback('');
            }}
          >
            Send feedback
          </Btn>
          <span className="hint">Only this scene is rebuilt. The old version is kept.</span>
        </div>
      </div>

      <div className="field">
        <label htmlFor={`nar-${scene.id}`}>Narration (edit to redo the voice and captions)</label>
        <textarea id={`nar-${scene.id}`} rows={3} value={narration} onChange={(e) => setNarration(e.target.value)} />
        <div className="actions">
          <Btn
            variant="secondary"
            icon="unmute"
            disabled={!narrationChanged || locked}
            title={!narrationChanged ? 'Change the narration first' : undefined}
            onClick={() => post({ t: 'editNarration', sceneId: scene.id, text: narration })}
          >
            Redo voice
          </Btn>
        </div>
      </div>

      {versions.length >= 2 ? (
        <div className="toolbar" role="group" aria-label="Compare versions">
          <label className="inline">
            Compare
            <select aria-label="First version to compare" value={cmpA} onChange={(e) => setCmpA(Number(e.target.value))}>
              {versions.map((v) => (
                <option key={v} value={v}>{`v${v}`}</option>
              ))}
            </select>
          </label>
          <label className="inline">
            with
            <select aria-label="Second version to compare" value={cmpB} onChange={(e) => setCmpB(Number(e.target.value))}>
              {versions.map((v) => (
                <option key={v} value={v}>{`v${v}`}</option>
              ))}
            </select>
          </label>
          <Btn variant="secondary" icon="diff" disabled={cmpA === cmpB} title={cmpA === cmpB ? 'Pick two different versions' : undefined} onClick={() => post({ t: 'compareVersions', sceneId: scene.id, a: cmpA, b: cmpB })}>
            Compare versions
          </Btn>
        </div>
      ) : null}
    </div>
  );
}
