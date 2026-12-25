// Builds the HyperFrames project of one scene in a temp folder, so the scene folder itself only ever holds what the
// extension and the model wrote:
//   <scene>/scene.html   the scene markup (what goes inside the composition root)
//   <scene>/scene.js     optional plain script: DC.props, DC.component, DC.animate
//   <scene>/props.json   SceneProps (fps, size, durationInFrames, cues, audio, clip, ...)
// The staged folder holds index.html (the page around the markup), scene.js, vendor/ (dc-kit.js, dc-kit.css, gsap.min.js)
// and assets/ (the voice and the clip). Every script in this folder stages a scene the same way.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const RUNTIME = path.resolve(HERE, "..");
export const DIST = path.join(RUNTIME, "dist");
export const TMP = path.join(RUNTIME, "tmp");

/** Environment for every HyperFrames call: no usage data, no skills written into the user's project. */
export const QUIET_ENV = { HYPERFRAMES_NO_TELEMETRY: "1", DO_NOT_TRACK: "1", HYPERFRAMES_SKIP_SKILLS: "1" };
for (const [k, v] of Object.entries(QUIET_ENV)) process.env[k] = v;

/** Composition id of every staged scene. */
export const COMPOSITION_ID = "scene";

export class StageError extends Error {
  constructor(file, message) {
    super(message);
    this.file = file;
  }
}

const VENDOR = ["dc-kit.js", "dc-kit.css", "gsap.min.js"];

/** Temp folders in flight, so an abort can remove them. */
export const activeWork = new Set();

export function removeActiveWork() {
  for (const d of activeWork) fs.rmSync(d, { recursive: true, force: true });
  activeWork.clear();
}

/** Reads and checks props.json. Throws StageError with the reason. */
export function readProps(sceneDir, override) {
  const file = path.join(sceneDir, "props.json");
  let props = override;
  if (!props) {
    try {
      props = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch (err) {
      throw new StageError("props.json", `props.json: ${err.message}`);
    }
  }
  for (const k of ["fps", "width", "height", "durationInFrames"]) {
    if (!Number.isFinite(props[k]) || props[k] <= 0) throw new StageError("props.json", `props.json: '${k}' must be a positive number`);
  }
  return props;
}

/**
 * The voice and clip named in props (relative to the scene folder, or absolute) that exist on disk, plus `extra`
 * (absolute paths the caller passes, which win). Remote URLs are left alone.
 */
export function sceneAssets(sceneDir, props, extra = {}) {
  const assets = {};
  for (const k of ["audio", "clip"]) {
    const v = props[k];
    if (typeof v !== "string" || !v || /^[a-z][a-z0-9+.-]*:/i.test(v)) continue;
    const file = path.isAbsolute(v) ? v : path.join(sceneDir, v);
    if (!path.isAbsolute(v) && path.relative(sceneDir, file).startsWith("..")) continue;
    if (fs.existsSync(file)) assets[k] = file;
  }
  for (const k of ["audio", "clip"]) if (extra[k] && fs.existsSync(extra[k])) assets[k] = extra[k];
  return assets;
}

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
/** JSON that is safe inside a <script> element. */
const scriptJson = (v) => JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

/** Seconds, rounded to the frame. */
const secs = (frames, fps) => Math.round((frames / fps) * 1000) / 1000;

/**
 * The page around the scene markup. Returns the HTML and the line of index.html on which the markup starts, so a lint
 * finding can be shown at its line in scene.html.
 */
export function pageHtml(markup, props, { audio, clip, hasScript, forLint = false }) {
  const w = props.width | 0;
  const h = props.height | 0;
  const duration = secs(props.durationInFrames, props.fps);
  const pageProps = { ...props, audio: audio ?? "", clip: clip ?? props.clip ?? "" };
  const head = [
    "<!doctype html>",
    "<html>",
    "<head>",
    '<meta charset="utf-8">',
    // The kit styles are ours and are left out of the page the linter reads, so its findings are about the scene.
    ...(forLint ? [] : ['<link rel="stylesheet" href="vendor/dc-kit.css">']),
    // The scene draws each frame from the frame number. A CSS transition would run on the browser clock between two
    // frames, so the same frame could look different on two renders: transitions and CSS animations are off.
    `<style>html,body{margin:0;padding:0;background:#000}#stage{position:relative;overflow:hidden;width:${w}px;height:${h}px}${forLint ? "" : "#stage *,#stage *::before,#stage *::after{transition:none!important;animation-play-state:paused!important}"}</style>`,
    "</head>",
    "<body>",
    `<div id="stage" data-composition-id="${COMPOSITION_ID}" data-start="0" data-duration="${duration}" data-width="${w}" data-height="${h}">`,
  ];
  const tail = [];
  // The clip is in the static page, so every HyperFrames tool finds it (the snapshot tool only sees media that is there
  // when the page loads). RecordedClip moves this element into its box, under the camera and the masks.
  if (clip) {
    tail.push(`<video id="dc-clip" class="clip" muted playsinline data-start="0" data-duration="${duration}" data-track-index="0" src="${esc(clip)}" style="width:100%;height:100%;object-fit:contain;position:absolute;left:0;top:0"></video>`);
  }
  if (audio) {
    const audioSecs = Math.min(duration, Number(props.audioSeconds) > 0 ? Number(props.audioSeconds) : duration);
    tail.push(`<audio id="dc-voice" class="clip" data-start="0" data-duration="${audioSecs}" data-track-index="2" data-has-audio="true" src="${esc(audio)}"></audio>`);
  }
  tail.push(
    `<script type="application/json" id="dc-props">${scriptJson(pageProps)}</script>`,
    '<script src="vendor/gsap.min.js"></script>',
    '<script src="vendor/dc-kit.js"></script>',
    ...(hasScript ? ['<script src="scene.js"></script>'] : []),
    `<script>window.__timelines = window.__timelines || {}; window.__timelines["${COMPOSITION_ID}"] = DC.mount("#stage");</script>`,
    "</div>",
    "</body>",
    "</html>",
    "",
  );
  return { html: [...head, markup, ...tail].join("\n"), markupLine: head.length + 1 };
}

/**
 * Stages one scene. Returns { dir, props, markupLine, lintHtml, cleanup }. `extra` gives absolute asset paths (audio,
 * clip) that win over the ones props.json names; `props` replaces props.json. `parent` is where the temp folder goes (default runtime/tmp).
 */
export function stageScene(sceneDir, { extra = {}, parent = TMP, props: override } = {}) {
  const src = path.resolve(sceneDir);
  const htmlFile = path.join(src, "scene.html");
  if (!fs.existsSync(htmlFile)) throw new StageError("scene.html", "scene.html not found");
  const props = readProps(src, override);
  for (const f of VENDOR) {
    if (!fs.existsSync(path.join(DIST, f))) throw new StageError("", `The runtime is missing dist/${f}. Reinstall the runtime from the setup check.`);
  }
  fs.mkdirSync(parent, { recursive: true });
  const dir = fs.mkdtempSync(path.join(parent, "stage-"));
  activeWork.add(dir);
  const cleanup = () => {
    activeWork.delete(dir);
    fs.rmSync(dir, { recursive: true, force: true });
  };
  try {
    fs.mkdirSync(path.join(dir, "vendor"));
    for (const f of VENDOR) fs.copyFileSync(path.join(DIST, f), path.join(dir, "vendor", f));
    const found = sceneAssets(src, props, extra);
    const rel = {};
    if (Object.keys(found).length) fs.mkdirSync(path.join(dir, "assets"));
    for (const [k, file] of Object.entries(found)) {
      const name = `${k}${path.extname(file).toLowerCase()}`;
      fs.copyFileSync(file, path.join(dir, "assets", name));
      rel[k] = `assets/${name}`;
    }
    const jsFile = path.join(src, "scene.js");
    const hasScript = fs.existsSync(jsFile);
    if (hasScript) fs.copyFileSync(jsFile, path.join(dir, "scene.js"));
    const markup = fs.readFileSync(htmlFile, "utf8").replace(/\r\n/g, "\n").trimEnd();
    const { html, markupLine } = pageHtml(markup, props, { audio: rel.audio, clip: rel.clip, hasScript });
    fs.writeFileSync(path.join(dir, "index.html"), html);
    const lintHtml = pageHtml(markup, props, { audio: rel.audio, clip: rel.clip, hasScript, forLint: true }).html;
    return { dir, props, markupLine, lintHtml, cleanup };
  } catch (err) {
    cleanup();
    throw err;
  }
}

/** The hyperframes CLI of this runtime. */
export const HYPERFRAMES_CLI = path.join(RUNTIME, "node_modules", "hyperframes", "bin", "hyperframes.mjs");
