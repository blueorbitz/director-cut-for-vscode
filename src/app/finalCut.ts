// Final cut: gathers the accepted version of every scene, writes subtitles, script and the manifest
// for the HyperFrames renderer, then renders. The manifest follows runtime/render.mjs: each scene has
// its version folder (scene.html), its props (SceneProps from runtime/src/kit/types.ts), absolute asset paths and
// the file the rendered scene is kept in, so the next final cut renders only the scenes that changed.
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { pathExists, readJsonFile, writeAtomic, writeJsonAtomic } from '../core/fsAtomic';
import { isInside } from '../core/paths';
import type { FinalCutManifest, ProgressFn } from '../core/ports';
import type { JobState, Scene, Storyboard } from '../core/schemas';
import { buildScriptMarkdown, toSrt, toVtt, type Cue } from '../core/subtitles';
import type { JobStore } from '../core/jobStore';

export const VIDEO = { fps: 30, width: 1920, height: 1080 } as const;
/** Names a recorded clip may have: capture.mjs writes clip.webm; clip.mp4 when it was converted (design 9). */
export const CLIP_NAMES = ['clip.mp4', 'clip.webm'] as const;

/** The recorded clip in a scene folder, or undefined. */
export async function findClip(dir: string): Promise<string | undefined> {
  for (const name of CLIP_NAMES) {
    const p = path.join(dir, name);
    if (await pathExists(p)) return p;
  }
  return undefined;
}

/** The rendered scene kept in its version folder for the next final cut. A version folder never changes once made. */
export const SCENE_RENDER_FILE = 'render.mp4';

export const OUT_FILES = ['final.mp4', 'subtitles.srt', 'subtitles.vtt', 'script.md', 'storyboard.json'] as const;

export class FinalCutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FinalCutError';
  }
}

export interface FinalScene {
  scene: Scene;
  version: number;
  dir: string;
  props: Record<string, unknown> & { fps: number; width: number; height: number; durationInFrames: number };
  cues: Cue[];
  narration: string;
  files: { scene: string; voice?: string; clip?: string };
}

async function opt(dir: string, name: string): Promise<string | undefined> {
  const p = path.join(dir, name);
  return (await pathExists(p)) ? p : undefined;
}

function isCue(c: unknown): c is Cue {
  return typeof c === 'object' && c !== null && typeof (c as Cue).start === 'number' && typeof (c as Cue).end === 'number' && typeof (c as Cue).text === 'string';
}

/** Accepted scenes still made in the old video format (a Scene.tsx and no scene.html), as "id (title)". */
export async function oldFormatScenes(store: JobStore, jobId: string, state: JobState, sb: Storyboard): Promise<string[]> {
  const old: string[] = [];
  for (const scene of sb.scenes) {
    const st = state.scenes[scene.id];
    const v = st?.acceptedVersion || st?.version;
    if (!v) continue;
    const d = store.sceneDir(jobId, scene.id, v);
    if (!(await pathExists(path.join(d, 'scene.html'))) && (await pathExists(path.join(d, 'Scene.tsx')))) old.push(scene.title ? `${scene.id} (${scene.title})` : scene.id);
  }
  return old;
}

/**
 * Scenes in storyboard order, each at its accepted version. Throws when one is not accepted or its files are missing, and
 * names every scene still made in the old video format, so no partial video is made.
 */
export async function collect(store: JobStore, jobId: string, state: JobState, sb: Storyboard): Promise<FinalScene[]> {
  const out: FinalScene[] = [];
  const old = await oldFormatScenes(store, jobId, state, sb);
  if (old.length > 0) throw new FinalCutError(`These scenes are in the old video format and must be rebuilt first: ${old.join(', ')}.`);
  for (const scene of sb.scenes) {
    const st = state.scenes[scene.id];
    if (st?.status !== 'accepted' || !st.acceptedVersion) throw new FinalCutError(`Scene ${scene.id} is not accepted.`);
    const dir = store.sceneDir(jobId, scene.id, st.acceptedVersion);
    const sceneFile = await opt(dir, 'scene.html');
    const propsFile = await opt(dir, 'props.json');
    if (!sceneFile || !propsFile) throw new FinalCutError(`Scene ${scene.id} version ${st.acceptedVersion} is missing scene.html or props.json.`);
    const props = (await readJsonFile(propsFile)) as FinalScene['props'];
    const cuesFile = await opt(dir, 'cues.json');
    const cues = cuesFile ? ((await readJsonFile(cuesFile)) as unknown[]).filter(isCue) : [];
    const narrationFile = await opt(dir, 'narration.txt');
    const voice = await opt(dir, 'voice.wav');
    const clip = await findClip(dir);
    out.push({
      scene,
      version: st.acceptedVersion,
      dir,
      props,
      cues,
      narration: narrationFile ? (await fsp.readFile(narrationFile, 'utf8')).trim() : '',
      files: { scene: sceneFile, ...(voice ? { voice } : {}), ...(clip ? { clip } : {}) }
    });
  }
  return out;
}

export function buildManifest(outputPath: string, scenes: readonly FinalScene[], music?: FinalCutManifest['music']): FinalCutManifest {
  const manifest: FinalCutManifest = {
    output: outputPath,
    fps: VIDEO.fps,
    width: VIDEO.width,
    height: VIDEO.height,
    scenes: scenes.map((s) => {
      for (const k of ['fps', 'width', 'height'] as const) {
        if (Number(s.props[k] ?? VIDEO[k]) !== VIDEO[k]) throw new FinalCutError(`Scene ${s.scene.id}: ${k} is ${String(s.props[k])}, the final cut uses ${VIDEO[k]}.`);
      }
      const assets: { audio?: string; clip?: string } = {};
      if (s.files.voice) assets.audio = s.files.voice;
      if (s.files.clip) assets.clip = s.files.clip;
      return {
        id: s.scene.id,
        dir: s.dir,
        props: { ...s.props, cues: s.cues },
        ...(Object.keys(assets).length ? { assets } : {}),
        cache: path.join(s.dir, SCENE_RENDER_FILE)
      };
    })
  };
  if (music?.file) manifest.music = music;
  return manifest;
}

/** Cues for the whole video: each scene's cues shifted by the length of the scenes before it. */
export function finalCues(scenes: readonly FinalScene[]): Cue[] {
  const out: Cue[] = [];
  let offset = 0;
  for (const s of scenes) {
    for (const c of s.cues) out.push({ start: Math.round((offset + c.start) * 1000) / 1000, end: Math.round((offset + c.end) * 1000) / 1000, text: c.text });
    offset += s.props.durationInFrames / s.props.fps;
  }
  return out;
}

export interface WrittenOutputs {
  names: string[];
}

/** subtitles.srt, subtitles.vtt, script.md and storyboard.json in the job's out/ folder. */
export async function writeOutputs(outDir: string, title: string, sb: Storyboard, scenes: readonly FinalScene[]): Promise<WrittenOutputs> {
  const cues = finalCues(scenes);
  await writeAtomic(path.join(outDir, 'subtitles.srt'), toSrt(cues));
  await writeAtomic(path.join(outDir, 'subtitles.vtt'), toVtt(cues));
  await writeAtomic(
    path.join(outDir, 'script.md'),
    buildScriptMarkdown(
      title,
      scenes.map((s) => ({ id: s.scene.id, title: s.scene.title, narration: s.narration, seconds: s.props.durationInFrames / s.props.fps }))
    )
  );
  await writeJsonAtomic(path.join(outDir, 'storyboard.json'), sb);
  return { names: ['subtitles.srt', 'subtitles.vtt', 'script.md', 'storyboard.json'] };
}

/**
 * Copies the finished files into `<copyFinalTo>/<jobId>`. Returns the folder, or undefined when no folder is set.
 * The folder is inside the project: the config validator guarantees it, and this checks again.
 */
export async function copyOutputs(outDir: string, workspaceRoot: string, copyFinalTo: string, jobId: string): Promise<string | undefined> {
  if (!copyFinalTo) return undefined;
  const target = path.resolve(workspaceRoot, copyFinalTo, jobId);
  if (!isInside(workspaceRoot, target)) throw new FinalCutError(`output.copyFinalTo must be inside the project: ${copyFinalTo}`);
  await fsp.mkdir(target, { recursive: true });
  for (const name of OUT_FILES) {
    const src = path.join(outDir, name);
    if (await pathExists(src)) await fsp.copyFile(src, path.join(target, name));
  }
  return target;
}

export interface FinalRenderDeps {
  store: JobStore;
  render: (manifest: FinalCutManifest, signal: AbortSignal, onProgress?: ProgressFn) => Promise<{ output: string }>;
}

/** Collects, writes outputs and the manifest, and renders. Returns the output file. Throws FinalCutError or a port error. */
export async function renderFinalCut(deps: FinalRenderDeps, jobId: string, signal: AbortSignal, onProgress?: ProgressFn): Promise<string> {
  const state = await deps.store.get(jobId);
  const sb = await deps.store.getStoryboard(jobId);
  if (!sb) throw new FinalCutError('There is no storyboard.');
  const scenes = await collect(deps.store, jobId, state, sb);
  const outDir = deps.store.outDir(jobId);
  await fsp.mkdir(outDir, { recursive: true });
  // The cut of an earlier run is not this cut: a failed re-render must not leave a final.mp4 that looks like a result (B-12b).
  await fsp.rm(path.join(outDir, 'final.mp4'), { force: true });
  const manifest = buildManifest(path.join(outDir, 'final.mp4'), scenes);
  await writeJsonAtomic(path.join(outDir, 'manifest.json'), manifest);
  await writeOutputs(outDir, state.title, sb, scenes);
  const res = await deps.render(manifest, signal, onProgress);
  return res.output;
}
