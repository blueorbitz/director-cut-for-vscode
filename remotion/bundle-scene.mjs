#!/usr/bin/env node
// Check, bundle and (optionally) render a still of one scene.
//
//   node bundle-scene.mjs <scene-dir> [--no-still] [--frame N]
//
// <scene-dir> holds Scene.tsx and props.json. Writes scene.bundle.mjs (self
// contained: its own React and Remotion, exports mount()) and still.png next to
// them. Prints one JSON line:
//   {"ok": true, "bundle": "...", "still": "...", "durationInFrames": 123}
//   {"ok": false, "stage": "typecheck|bundle|still|input", "errors": [{...}]}
// SIGTERM or SIGINT stops the work and exits 130 with stage "aborted".
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const NODE_MODULES = path.join(HERE, "node_modules");
const KIT = path.join(HERE, "src", "kit", "index.ts");
const STAGESHOW = path.join(HERE, "src", "stageshow", "kit", "index.ts");
const slash = (p) => p.split(path.sep).join("/");

/** Module aliases shared by the type check, esbuild and the Remotion bundler. */
export const ALIASES = { "@dc/kit": KIT, "@dc/stageshow": STAGESHOW };

// ---------------------------------------------------------------- type check
export async function typecheckScene(sceneFile) {
  const ts = require("typescript");
  const options = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    jsx: ts.JsxEmit.ReactJSX,
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    esModuleInterop: true,
    allowImportingTsExtensions: true,
    lib: ["lib.es2022.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"],
    types: [],
    baseUrl: HERE,
    paths: {
      "@dc/kit": [slash(KIT)],
      "@dc/stageshow": [slash(STAGESHOW)],
      "*": [slash(path.join(NODE_MODULES, "@types", "*")), slash(path.join(NODE_MODULES, "*"))],
    },
    typeRoots: [path.join(NODE_MODULES, "@types")],
  };
  const program = ts.createProgram([sceneFile], options);
  const scene = path.resolve(sceneFile);
  const diags = ts.getPreEmitDiagnostics(program).filter((d) => {
    if (d.category !== ts.DiagnosticCategory.Error) return false;
    // Only report problems in the scene itself; the kit is ours.
    return d.file && path.resolve(d.file.fileName) === scene;
  });
  return diags.map((d) => {
    const pos = d.file ? d.file.getLineAndCharacterOfPosition(d.start ?? 0) : { line: 0, character: 0 };
    return {
      file: d.file ? path.basename(d.file.fileName) : "",
      line: pos.line + 1,
      column: pos.character + 1,
      message: ts.flattenDiagnosticMessageText(d.messageText, "\n"),
    };
  });
}

// -------------------------------------------------------------------- bundle
function cssPlugin() {
  return {
    name: "inject-css",
    setup(build) {
      build.onLoad({ filter: /\.css$/ }, async (args) => {
        const css = await fs.promises.readFile(args.path, "utf8");
        const id = createHash("sha1").update(args.path).digest("hex").slice(0, 10);
        const js =
          `const id = "dc-css-${id}";\n` +
          `if (typeof document !== "undefined" && !document.getElementById(id)) {\n` +
          `  const s = document.createElement("style"); s.id = id; s.textContent = ${JSON.stringify(css)};\n` +
          `  document.head.appendChild(s);\n}\n`;
        return { contents: js, loader: "js" };
      });
    },
  };
}

function entrySource(sceneFile) {
  return `
import React from "react";
import { createRoot } from "react-dom/client";
import { Player } from "@remotion/player";
import Scene from ${JSON.stringify(slash(sceneFile))};

export { Scene };

/** Play the scene in a container. Returns { unmount, player } (player is the Remotion PlayerRef). */
export function mount(container, props, options = {}) {
  const root = createRoot(container);
  const ref = React.createRef();
  root.render(
    React.createElement(Player, {
      ref,
      component: Scene,
      inputProps: props,
      durationInFrames: props.durationInFrames,
      fps: props.fps,
      compositionWidth: props.width,
      compositionHeight: props.height,
      controls: options.controls !== false,
      autoPlay: !!options.autoPlay,
      loop: !!options.loop,
      style: { width: "100%" },
    }),
  );
  return { unmount: () => root.unmount(), player: ref };
}
`;
}

export async function bundleScene(sceneFile, outFile) {
  const esbuild = await import("esbuild");
  try {
    await esbuild.build({
      stdin: { contents: entrySource(sceneFile), resolveDir: path.dirname(sceneFile), loader: "js", sourcefile: "entry.js" },
      outfile: outFile,
      bundle: true,
      format: "esm",
      platform: "browser",
      target: "es2022",
      jsx: "automatic",
      alias: ALIASES,
      nodePaths: [NODE_MODULES],
      plugins: [cssPlugin()],
      loader: { ".svg": "dataurl", ".png": "dataurl", ".jpg": "dataurl", ".woff2": "dataurl", ".ttf": "dataurl" },
      define: { "process.env.NODE_ENV": '"production"' },
      logLevel: "silent",
      legalComments: "none",
    });
    return [];
  } catch (err) {
    const errors = (err.errors || []).map((e) => ({
      file: e.location ? path.basename(e.location.file) : "",
      line: e.location ? e.location.line : 0,
      column: e.location ? e.location.column + 1 : 0,
      message: e.text,
    }));
    return errors.length ? errors : [{ file: "", line: 0, column: 0, message: String(err.message || err) }];
  }
}

// --------------------------------------------------------------------- still
/**
 * The audio and clip files a scene uses. props.json names them relative to the scene folder ("voice.wav",
 * "clip.webm"), the way the scene builder writes it; an absolute path that exists works too. Returns the absolute
 * files and the props without them, ready to be staged like render.mjs does.
 */
export function sceneAssets(sceneDir, props) {
  const assets = {};
  const rest = { ...props };
  for (const k of ["audio", "clip"]) {
    const v = props[k];
    if (typeof v !== "string" || !v || /^[a-z][a-z0-9+.-]*:/i.test(v)) continue;
    const file = path.isAbsolute(v) ? v : path.join(sceneDir, v);
    if (!path.isAbsolute(v) && path.relative(sceneDir, file).startsWith("..")) continue;
    if (fs.existsSync(file)) {
      assets[k] = file;
      rest[k] = "";
    }
  }
  return { assets, props: rest };
}

/** Temp dirs in flight, so an abort can remove them. */
const activeWork = new Set();
let cancelSignal;

/**
 * Bundles the scene once and calls `fn({ serveUrl, comp, props, renderStill })` so one bundle can render many stills.
 * The voice and clip are served from a public dir, as in the final cut (render.mjs); a bare "clip.webm" would 404.
 */
async function withBundle(sceneFile, rawProps, workParent, fn) {
  const { bundle } = await import("@remotion/bundler");
  const { renderStill, selectComposition } = await import("@remotion/renderer");
  const work = fs.mkdtempSync(path.join(workParent, ".still-"));
  activeWork.add(work);
  try {
    const publicDir = path.join(work, "public");
    fs.mkdirSync(publicDir);
    const { assets, props } = sceneAssets(path.dirname(sceneFile), rawProps);
    for (const [k, file] of Object.entries(assets)) {
      const name = `${k}${path.extname(file)}`;
      fs.copyFileSync(file, path.join(publicDir, name));
      props[k] = `__static/${name}`;
    }
    const entry = path.join(work, "index.tsx");
    fs.writeFileSync(
      entry,
      `import React from "react";
import { Composition, registerRoot } from "remotion";
import { resolveAsset } from ${JSON.stringify(slash(path.join(HERE, "src", "Final.tsx")))};
import Scene from ${JSON.stringify(slash(sceneFile))};
const Host = (p) => React.createElement(Scene, { ...p, audio: resolveAsset(p.audio), clip: p.clip ? resolveAsset(p.clip) : p.clip });
const Root = () => React.createElement(Composition, {
  id: "scene", component: Host,
  durationInFrames: ${Math.max(1, props.durationInFrames | 0)}, fps: ${props.fps | 0},
  width: ${props.width | 0}, height: ${props.height | 0}, defaultProps: ${JSON.stringify(props)},
});
registerRoot(Root);
`,
    );
    const serveUrl = await bundle({
      entryPoint: entry,
      publicDir,
      webpackOverride: (config) => ({
        ...config,
        resolve: {
          ...config.resolve,
          alias: { ...(config.resolve?.alias || {}), ...ALIASES },
          modules: [...(config.resolve?.modules || ["node_modules"]), NODE_MODULES],
        },
        resolveLoader: { ...(config.resolveLoader || {}), modules: ["node_modules", NODE_MODULES] },
      }),
    });
    const comp = await selectComposition({ serveUrl, id: "scene", inputProps: props, ...(cancelSignal ? { cancelSignal } : {}) });
    return await fn({ serveUrl, comp, props, renderStill });
  } finally {
    activeWork.delete(work);
    fs.rmSync(work, { recursive: true, force: true });
  }
}

export async function renderSceneStill(sceneFile, rawProps, outFile, frame) {
  await withBundle(sceneFile, rawProps, path.dirname(outFile), async ({ serveUrl, comp, props, renderStill }) => {
    const at = Math.min(comp.durationInFrames - 1, frame ?? Math.floor(comp.durationInFrames / 2));
    await renderStill({ composition: comp, serveUrl, output: outFile, frame: at, inputProps: props, ...(cancelSignal ? { cancelSignal } : {}) });
  });
}

/**
 * Renders several frames from one bundle for the layout checks. `jobs` is [{ frame, jpeg }]: every frame gets a full size PNG
 * (for pixel statistics) and a probe (`DCPROBE {json}` lines the kit's Probe logs in the browser: text boxes, sizes, marks);
 * a frame with `jpeg: true` also gets a JPEG at two thirds size for a critic that can see.
 * Returns [{ frame, png, jpg?, probe? }].
 */
export async function renderSceneFrames(sceneFile, rawProps, outDir, jobs) {
  fs.mkdirSync(outDir, { recursive: true });
  return withBundle(sceneFile, { ...rawProps, probe: true }, outDir, async ({ serveUrl, comp, props, renderStill }) => {
    const out = [];
    for (const job of jobs) {
      const at = Math.min(comp.durationInFrames - 1, Math.max(0, job.frame));
      let probe;
      const onBrowserLog = (log) => {
        const m = /^DCPROBE (.*)$/s.exec(log.text || "");
        if (m) {
          try {
            probe = JSON.parse(m[1]);
          } catch {
            /* a cut line is no probe */
          }
        }
      };
      const png = path.join(outDir, `f${String(at).padStart(5, "0")}.png`);
      await renderStill({ composition: comp, serveUrl, output: png, frame: at, inputProps: props, onBrowserLog, ...(cancelSignal ? { cancelSignal } : {}) });
      const item = { frame: at, png, ...(probe ? { probe } : {}) };
      if (job.jpeg) {
        const jpg = path.join(outDir, `f${String(at).padStart(5, "0")}.jpg`);
        await renderStill({
          composition: comp,
          serveUrl,
          output: jpg,
          frame: at,
          inputProps: { ...props, probe: false },
          imageFormat: "jpeg",
          jpegQuality: 80,
          scale: 2 / 3,
          ...(cancelSignal ? { cancelSignal } : {}),
        });
        item.jpg = jpg;
      }
      out.push(item);
    }
    return out;
  });
}

// ----------------------------------------------------------------------- run
export async function run(sceneDir, { still = true, frame } = {}) {
  const dir = path.resolve(sceneDir);
  const sceneFile = path.join(dir, "Scene.tsx");
  const propsFile = path.join(dir, "props.json");
  const fail = (stage, errors) => ({ ok: false, stage, errors });
  if (!fs.existsSync(sceneFile)) return fail("input", [{ file: "Scene.tsx", line: 0, column: 0, message: "Scene.tsx not found" }]);
  let props;
  try {
    props = JSON.parse(fs.readFileSync(propsFile, "utf8"));
  } catch (err) {
    return fail("input", [{ file: "props.json", line: 0, column: 0, message: `props.json: ${err.message}` }]);
  }
  for (const k of ["fps", "width", "height", "durationInFrames"]) {
    if (!Number.isFinite(props[k]) || props[k] <= 0) {
      return fail("input", [{ file: "props.json", line: 0, column: 0, message: `props.json: '${k}' must be a positive number` }]);
    }
  }
  const tsErrors = await typecheckScene(sceneFile);
  if (tsErrors.length) return fail("typecheck", tsErrors);
  const out = path.join(dir, "scene.bundle.mjs");
  const bErrors = await bundleScene(sceneFile, out);
  if (bErrors.length) return fail("bundle", bErrors);
  const result = { ok: true, bundle: out, durationInFrames: props.durationInFrames };
  if (still) {
    const png = path.join(dir, "still.png");
    try {
      await renderSceneStill(sceneFile, props, png, frame);
      result.still = png;
    } catch (err) {
      return fail("still", [{ file: "", line: 0, column: 0, message: String(err.message || err).slice(0, 2000) }]);
    }
  }
  return result;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const args = process.argv.slice(2);
  const dir = args.find((a) => !a.startsWith("--"));
  if (!dir) {
    console.log(JSON.stringify({ ok: false, stage: "input", errors: [{ message: "usage: bundle-scene.mjs <scene-dir>" }] }));
    process.exit(2);
  }
  const { makeCancelSignal } = await import("@remotion/renderer");
  const cancelling = makeCancelSignal();
  cancelSignal = cancelling.cancelSignal;
  let aborted = false;
  let running = Promise.resolve();
  const onSignal = async () => {
    if (aborted) return;
    aborted = true;
    cancelling.cancel();
    await Promise.race([running.catch(() => {}), new Promise((r) => setTimeout(r, 5000))]);
    for (const d of activeWork) fs.rmSync(d, { recursive: true, force: true });
    const line = { ok: false, stage: "aborted", errors: [{ file: "", line: 0, column: 0, message: "aborted" }] };
    process.stdout.write(JSON.stringify(line) + "\n", () => process.exit(130));
  };
  process.on("SIGTERM", onSignal);
  process.on("SIGINT", onSignal);
  const fi = args.indexOf("--frame");
  const fr = args.indexOf("--frames");
  if (fr >= 0) {
    // --frames 15,45:j,90:j  renders those frames from one bundle into <scene>/check (":j" also makes a JPEG). Used by the layout checks.
    const jobs = String(args[fr + 1] || "")
      .split(",")
      .filter(Boolean)
      .map((s) => ({ frame: Number(s.split(":")[0]), jpeg: s.endsWith(":j") }))
      .filter((j) => Number.isFinite(j.frame));
    running = (async () => {
      const dirAbs = path.resolve(dir);
      try {
        const props = JSON.parse(fs.readFileSync(path.join(dirAbs, "props.json"), "utf8"));
        const frames = await renderSceneFrames(path.join(dirAbs, "Scene.tsx"), props, path.join(dirAbs, "check"), jobs);
        return { ok: true, frames };
      } catch (err) {
        return { ok: false, stage: "frames", errors: [{ file: "", line: 0, column: 0, message: String(err.message || err).slice(0, 1500) }] };
      }
    })();
  } else running = run(dir, { still: !args.includes("--no-still"), frame: fi >= 0 ? Number(args[fi + 1]) : undefined });
  const res = await running;
  if (!aborted) {
    process.stdout.write(JSON.stringify(res) + "\n", () => process.exit(res.ok ? 0 : 1));
  }
}
