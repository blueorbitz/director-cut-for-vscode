// Fixture JobViews for SSR tests, the harness and the screenshot run.
import type { ChatEntryView, JobView, SceneView } from '../../src/shared/protocol';
import { makeBrief } from '../helpers/fixtures';

export interface Fixture {
  job: JobView;
  chat?: ChatEntryView[];
  model?: string;
  /** Step the panel should show. Defaults to job.step. */
  step?: JobView['step'];
}

const AT = '2026-12-17T10:00:00.000Z';

function scene(i: number, over: Partial<SceneView> = {}): SceneView {
  const kinds = ['faux', 'record', 'record', 'record', 'card'] as const;
  const titles = ['The problem', 'Add to cart', 'Pay with card', 'Order tracking', 'Wrap up'];
  return {
    id: `s${i}`,
    title: titles[i - 1] ?? `Scene ${i}`,
    kind: kinds[i - 1] ?? 'faux',
    seconds: [12, 16, 18, 24, 10][i - 1] ?? 10,
    narration: `Narration for scene ${i}. One form, no redirect.`,
    status: 'pending',
    version: 0,
    versions: [],
    ...over
  };
}

export function makeJob(over: Partial<JobView> = {}): JobView {
  const scenes = [1, 2, 3, 4, 5].map((i) => scene(i));
  return {
    id: 'checkout-flow',
    title: 'Checkout flow demo',
    status: 'storyboard_review',
    step: 'storyboard',
    steps: { brief: 'reached', storyboard: 'current', scenes: 'locked', final: 'locked' },
    brief: makeBrief({
      text: 'Show the new one-page checkout: add an item, pay by card, see the order tracking page. Audience: other engineers on my team. Calm tone.',
      source: { type: 'folder', value: 'C:\\work\\shop' },
      lengthSeconds: 90,
      run: { mode: 'task', task: 'npm: dev' },
      authSite: 'http://localhost:3000'
    }),
    storyboard: {
      version: 3,
      by: 'user',
      at: AT,
      summary: 'Shortened the card scene',
      scenes,
      totalSeconds: scenes.reduce((a, s) => a + s.seconds, 0),
      estimate: { modelCalls: 5, maxModelCalls: 100, recordings: 3, voiceClips: 5 }
    },
    versions: [
      { version: 3, by: 'user', at: AT, summary: 'Shortened the card scene' },
      { version: 2, by: 'crew', at: '2026-12-17T09:30:00.000Z', summary: 'Added a declined-card scene' },
      { version: 1, by: 'crew', at: '2026-12-17T09:00:00.000Z', summary: 'First storyboard from the brief' }
    ],
    run: { live: false, paused: false, interrupted: false },
    output: [],
    canConfirm: true,
    canStartBuilding: false,
    canMakeFinalCut: false,
    storyboardLocked: false,
    requestsPending: 0,
    ...over
  };
}

function withScenes(job: JobView, scenes: SceneView[]): JobView {
  if (!job.storyboard) return job;
  return { ...job, storyboard: { ...job.storyboard, scenes, totalSeconds: scenes.reduce((a, s) => a + s.seconds, 0) } };
}

const CHAT: ChatEntryView[] = [
  { id: 'c1', at: AT, kind: 'user', text: 'Make the card scene shorter and add a declined card.' },
  { id: 'c2', at: AT, kind: 'run', run: { role: 'director', status: 'done', label: 'Edited the storyboard to v4', detail: 'edit_storyboard: 5 scenes\nsave_storyboard v4' } },
  { id: 'c3', at: AT, kind: 'run', run: { role: 'scene-builder', sceneId: 's3', status: 'running', label: 'Building scene 3' } },
  { id: 'c4', at: AT, kind: 'assistant', text: 'Updated to v4. Keep or Undo it in the Storyboard step.' }
];

const emptyBrief = makeJob({
  status: 'draft',
  step: 'brief',
  steps: { brief: 'current', storyboard: 'locked', scenes: 'locked', final: 'locked' },
  title: 'New video',
  brief: makeBrief({ text: '', source: { type: 'none', value: '' }, lengthSeconds: 60, audience: '', tone: '' }),
  versions: [],
  canConfirm: false
});
delete emptyBrief.storyboard;

const storyboardReview = makeJob();

const aiChangePending = makeJob({
  pendingAiChange: {
    fromVersion: 3,
    toVersion: 4,
    summary: 'Made the card scene shorter and added a declined card.',
    added: ['3b Declined card (stage, 8 s)'],
    removed: ['3 Pay with card (record, 18 s)'],
    changed: ['3 Pay with card: 18 s to 14 s']
  }
});

const buildingScenes: SceneView[] = [
  scene(1, { status: 'accepted', version: 1, acceptedVersion: 1, versions: [1], stillUri: '/media/still.svg' }),
  scene(2, { status: 'accepted', version: 1, acceptedVersion: 1, versions: [1], stillUri: '/media/still.svg' }),
  scene(3, { status: 'building', active: true, version: 0 }),
  scene(4),
  scene(5)
];
const scenesBuilding = withScenes(
  makeJob({
    status: 'building',
    step: 'scenes',
    steps: { brief: 'reached', storyboard: 'reached', scenes: 'current', final: 'locked' },
    run: { live: true, paused: false, interrupted: false, sceneId: 's3', label: 'Scene 3: writing Scene.tsx', progress: 0.42 },
    canConfirm: false
  }),
  buildingScenes
);

const readyScenes: SceneView[] = [
  scene(1, { status: 'accepted', version: 1, acceptedVersion: 1, versions: [1], stillUri: '/media/still.svg' }),
  scene(2, { status: 'accepted', version: 1, acceptedVersion: 1, versions: [1], stillUri: '/media/still.svg' }),
  scene(3, {
    status: 'ready',
    version: 2,
    versions: [1, 2],
    previewUri: '/media/preview.webm',
    stillUri: '/media/still.svg',
    captionsUri: '/media/captions.vtt'
  }),
  scene(4),
  scene(5)
];
const sceneReady = withScenes(
  makeJob({
    status: 'scenes_review',
    step: 'scenes',
    steps: { brief: 'reached', storyboard: 'reached', scenes: 'current', final: 'locked' },
    canConfirm: false
  }),
  readyScenes
);

const failedScenes: SceneView[] = readyScenes.map((s) =>
  s.id === 's3'
    ? { ...scene(3), status: 'failed', version: 1, versions: [1], error: "Scene.tsx(14,9): error TS2322: Type 'string' is not assignable to type 'number'.", stillUri: '/media/still.svg' }
    : s
);
const sceneFailed = withScenes(
  makeJob({
    status: 'scenes_review',
    step: 'scenes',
    steps: { brief: 'reached', storyboard: 'reached', scenes: 'current', final: 'locked' },
    canConfirm: false
  }),
  failedScenes
);

const doneScenes = readyScenes.map((s) => ({ ...s, status: 'accepted' as const, version: Math.max(1, s.version), acceptedVersion: Math.max(1, s.version), versions: s.versions.length ? s.versions : [1] }));
const finalCutDone = withScenes(
  makeJob({
    status: 'done',
    step: 'final',
    steps: { brief: 'reached', storyboard: 'reached', scenes: 'reached', final: 'current' },
    output: [
      { name: 'final.mp4', uri: '/media/final.mp4', bytes: 8_423_511 },
      { name: 'subtitles.srt', uri: '/media/subtitles.srt', bytes: 1_204 },
      { name: 'subtitles.vtt', uri: '/media/subtitles.vtt', bytes: 1_310 },
      { name: 'script.md', uri: '/media/script.md', bytes: 2_048 },
      { name: 'storyboard.json', uri: '/media/storyboard.json', bytes: 3_377 }
    ],
    canMakeFinalCut: true,
    canConfirm: false
  }),
  doneScenes
);

const interrupted = withScenes(
  makeJob({
    status: 'building',
    step: 'scenes',
    steps: { brief: 'reached', storyboard: 'reached', scenes: 'current', final: 'locked' },
    run: { live: false, paused: false, interrupted: true },
    canStartBuilding: true,
    canConfirm: false
  }),
  buildingScenes.map((s) => (s.id === 's3' ? { ...s, status: 'pending' as const, active: false } : s))
);

const needsSignIn = withScenes(
  makeJob({
    status: 'building',
    step: 'scenes',
    steps: { brief: 'reached', storyboard: 'reached', scenes: 'current', final: 'locked' },
    run: { live: true, paused: true, interrupted: false, sceneId: 's3', label: 'Waiting for you to sign in', needsSignIn: true },
    canConfirm: false
  }),
  buildingScenes
);

/** The orchestrator holds the run (status stays building) because the model failed: reason plus Resume. */
const heldModelError = withScenes(
  makeJob({
    status: 'building',
    step: 'scenes',
    steps: { brief: 'reached', storyboard: 'reached', scenes: 'current', final: 'locked' },
    run: {
      live: true,
      paused: true,
      interrupted: false,
      sceneId: 's3',
      holdReason: "The model's quota or rate limit was reached. Wait, or pick another model, then resume."
    },
    canConfirm: false
  }),
  buildingScenes
);

/** The run waits for a third-party URL the crew wants to record. */
const heldUrl = withScenes(
  makeJob({
    status: 'building',
    step: 'scenes',
    steps: { brief: 'reached', storyboard: 'reached', scenes: 'current', final: 'locked' },
    run: { live: true, paused: true, interrupted: false, sceneId: 's3', needsUrlConfirm: 'https://pay.example.com/checkout', holdReason: 'Allow pay.example.com before recording.' },
    canConfirm: false
  }),
  buildingScenes
);

export type FixtureName =
  | 'empty-brief'
  | 'storyboard-review'
  | 'ai-change-pending'
  | 'scenes-building'
  | 'scene-ready'
  | 'scene-failed'
  | 'final-cut-done'
  | 'interrupted'
  | 'needs-sign-in'
  | 'held-model-error'
  | 'held-url';

export const FIXTURES: Record<FixtureName, Fixture> = {
  'empty-brief': { job: emptyBrief },
  'storyboard-review': { job: storyboardReview, chat: CHAT, model: 'Claude Sonnet (own key)' },
  'ai-change-pending': { job: aiChangePending },
  'scenes-building': { job: scenesBuilding },
  'scene-ready': { job: sceneReady, chat: CHAT },
  'scene-failed': { job: sceneFailed },
  'final-cut-done': { job: finalCutDone },
  interrupted: { job: interrupted },
  'needs-sign-in': { job: needsSignIn },
  'held-model-error': { job: heldModelError },
  'held-url': { job: heldUrl }
};

export const FIXTURE_NAMES = Object.keys(FIXTURES) as FixtureName[];

export const CHAT_FIXTURE = CHAT;
