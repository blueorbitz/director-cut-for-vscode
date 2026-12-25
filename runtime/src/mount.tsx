// DC: the browser API of the scene bundle (dist/dc-kit.js, global `DC`).
//
// A scene page is plain HTML. Inside the composition root the scene writes kit parts as tags:
//   <dc-scene-frame> ... </dc-scene-frame>        a kit part (`dc-` + the part name in kebab case)
//   <ss-window title="Billing"> ... </ss-window>   a Stageshow part (`ss-` + the name)
//   <x-my-part></x-my-part>                         a part the scene defined in scene.js with DC.component
// Attributes become props: `focus-x` is `focusX`; a value that parses as JSON (`[960,540]`, `1.4`, `true`, `{"a":1}`)
// is that value, else the string. `$scene.cues` or `$data.rows` reads a value from the scene props or the scene data.
// Plain HTML elements, text, `class` and `style` are kept as they are. An `x-*` part gets `scene` (the SceneProps).
//
// DC.mount(root) reads the markup once, renders it with React for frame 0 and returns one paused GSAP timeline that
// HyperFrames seeks. Every seek renders the frame it lands on, so a frame always draws the same pixels. The page template
// registers the timeline: window.__timelines[id] = DC.mount("#stage").
import React from "react";
import htm from "htm";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import * as Kit from "./kit";
import * as Stageshow from "./stageshow/kit";
import { FrameProvider, type VideoConfig } from "./frame";
import * as Frame from "./frame";
import { collectProbe } from "./kit/Probe";
import type { SceneProps } from "./kit/types";

type AnyProps = Record<string, unknown>;
type Component = React.ComponentType<AnyProps>;

interface GsapTimeline {
  to(target: object, vars: AnyProps, position?: number): GsapTimeline;
  duration(): number;
  seek(t: number): GsapTimeline;
}
interface Gsap {
  timeline(vars?: AnyProps): GsapTimeline;
}

/** A function component, or a memo / forwardRef object. */
const isComponent = (v: unknown): v is Component => typeof v === "function" || (typeof v === "object" && v !== null && "$$typeof" in v);

/** `scene-frame` -> `SceneFrame`. */
export const pascal = (kebab: string): string => kebab.split("-").filter(Boolean).map((w) => w[0]!.toUpperCase() + w.slice(1)).join("");
/** `focus-x` -> `focusX`. */
export const camel = (kebab: string): string => kebab.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase());

function partsOf(mod: Record<string, unknown>): Record<string, Component> {
  const out: Record<string, Component> = {};
  for (const [name, v] of Object.entries(mod)) {
    if (!/^[A-Z][A-Za-z0-9]*$/.test(name) || /^[A-Z0-9_]+$/.test(name)) continue;
    if (isComponent(v)) out[name] = v as Component;
  }
  return out;
}

const KIT_PARTS = partsOf(Kit as Record<string, unknown>);
const STAGESHOW_PARTS = partsOf(Stageshow as Record<string, unknown>);
const custom: Record<string, Component> = {};
const propsById: Record<string, AnyProps> = {};
const animations: Array<(tl: GsapTimeline, scene: SceneProps) => void> = [];

/** The names a scene can use, for the scene checks: `dc-*` and `ss-*` tags. */
export function tags(): { kit: string[]; stageshow: string[] } {
  const kebab = (n: string) => n.replace(/([a-z0-9])([A-Z])/g, "$1-$2").replace(/([A-Z])([A-Z][a-z])/g, "$1-$2").toLowerCase();
  return { kit: Object.keys(KIT_PARTS).map((n) => "dc-" + kebab(n)), stageshow: Object.keys(STAGESHOW_PARTS).map((n) => "ss-" + kebab(n)) };
}

export class UnknownTagError extends Error {}

function resolveTag(tag: string): Component | string {
  const t = tag.toLowerCase();
  const pick = (table: Record<string, Component>, prefix: string, label: string): Component => {
    const name = pascal(t.slice(prefix.length));
    const c = table[name];
    if (!c) throw new UnknownTagError(`Unknown tag <${t}>: there is no ${label} part named ${name}.`);
    return c;
  };
  if (t.startsWith("dc-")) return pick(KIT_PARTS, "dc-", "kit");
  if (t.startsWith("ss-")) return pick(STAGESHOW_PARTS, "ss-", "Stageshow");
  if (t.startsWith("x-")) return pick(custom, "x-", "custom (DC.component)");
  return t;
}

/** Parses an attribute value: JSON when it parses, `$scene.x` / `$data.x` from the scene, else the string. */
export function parseValue(raw: string, scene: SceneProps, data: AnyProps): unknown {
  if (raw.startsWith("$scene") || raw.startsWith("$data")) {
    const [head, ...path] = raw.slice(1).split(".");
    let v: unknown = head === "scene" ? scene : data;
    for (const k of path) v = v == null ? undefined : (v as AnyProps)[k];
    return v;
  }
  const s = raw.trim();
  if (s === "") return raw;
  if (/^(-?\d|\[|\{|true$|false$|null$|")/.test(s)) {
    try {
      return JSON.parse(s);
    } catch {
      return raw;
    }
  }
  return raw;
}

/** `a: 1px; background-color: red` -> `{ a: "1px", backgroundColor: "red" }`. Custom properties keep their name. */
export function styleObject(css: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const decl of css.split(";")) {
    const i = decl.indexOf(":");
    if (i < 0) continue;
    const k = decl.slice(0, i).trim();
    const v = decl.slice(i + 1).trim();
    if (!k) continue;
    out[k.startsWith("--") ? k : camel(k)] = v;
  }
  return out;
}

/** Props a part gets from the scene when the markup does not set them. */
function sceneDefaults(name: string, scene: SceneProps): AnyProps {
  switch (name) {
    case "SceneFrame":
      return { scene };
    case "Captions":
      return { cues: scene.cues };
    case "RecordedClip":
      return { src: scene.clip ?? "", maskRegions: scene.maskRegions ?? [] };
    case "__custom":
      return { scene };
    case "AutoCamera":
    case "CursorTrail":
    case "ClickRipple":
      return { events: scene.events ?? [] };
    default:
      return {};
  }
}

/** Turns the scene markup into a React tree. Called once; the tree is the same for every frame. */
export function toTree(node: Node, scene: SceneProps, data: AnyProps, key?: number): React.ReactNode {
  if (node.nodeType === 3) return node.nodeValue;
  if (node.nodeType !== 1) return null;
  const el = node as Element;
  const tag = el.tagName.toLowerCase();
  if (tag === "script" || tag === "style" || tag === "template") return null;
  if ((tag === "audio" || tag === "video") && el.classList.contains("clip") && !el.closest("[data-dc-tree]")) return null;
  const type = resolveTag(tag);
  const isPart = typeof type !== "string";
  const props: AnyProps = isPart ? sceneDefaults(tag.startsWith("x-") ? "__custom" : pascal(tag.replace(/^(dc|ss)-/, "")), scene) : {};
  if (key !== undefined) props.key = key;
  for (const attr of Array.from(el.attributes)) {
    const n = attr.name;
    if (n === "class") props.className = attr.value;
    // `style` is CSS, except on a part where it holds a plain word (dc-auto-camera style="calm").
    else if (n === "style") props.style = isPart && !attr.value.includes(":") ? attr.value.trim() : styleObject(attr.value);
    else if (n.startsWith("data-") || n.startsWith("aria-")) props[n] = attr.value;
    else if (!isPart) props[n === "for" ? "htmlFor" : camel(n)] = attr.value;
    else props[camel(n)] = parseValue(attr.value, scene, data);
  }
  const id = el.getAttribute("id");
  if (id && propsById[id]) Object.assign(props, propsById[id]);
  const children = Array.from(el.childNodes)
    .filter((c) => !(c.nodeType === 3 && !(c.nodeValue ?? "").trim() && isPart))
    .map((c, i) => toTree(c, scene, data, i));
  return React.createElement(type as Component, props, ...(children.length ? children : []));
}

function readScene(root: Element): SceneProps {
  const holder = root.querySelector('script[type="application/json"]#dc-props') ?? document.getElementById("dc-props");
  if (!holder || !holder.textContent) throw new Error("DC.mount: the page has no <script type=\"application/json\" id=\"dc-props\">.");
  return JSON.parse(holder.textContent) as SceneProps;
}

export interface Mounted {
  timeline: GsapTimeline;
  /** Draws one frame now (the checks use it; HyperFrames seeks the timeline instead). */
  draw(frame: number): void;
  scene: SceneProps;
}

let current: Mounted | undefined;

export function mount(target: string | Element): GsapTimeline {
  const root = typeof target === "string" ? document.querySelector(target) : target;
  if (!root) throw new Error(`DC.mount: ${String(target)} was not found.`);
  const scene = readScene(root);
  const data = ((scene as unknown as AnyProps).data as AnyProps | undefined) ?? {};
  const fps = scene.fps || 30;
  const total = Math.max(1, Math.round(scene.durationInFrames || 1));
  const config: VideoConfig = { fps, width: scene.width || 1920, height: scene.height || 1080, durationInFrames: total };

  const markup = Array.from(root.childNodes).filter((n) => {
    if (n.nodeType !== 1) return n.nodeType === 3 && (n.nodeValue ?? "").trim() !== "";
    const t = (n as Element).tagName.toLowerCase();
    return t !== "script" && !((t === "audio" || t === "video") && (n as Element).classList.contains("clip"));
  });
  const tree = markup.map((n, i) => toTree(n, scene, data, i));
  for (const n of markup) n.parentNode?.removeChild(n);

  const host = document.createElement("div");
  host.setAttribute("data-dc-tree", "");
  host.style.cssText = `position:absolute;left:0;top:0;width:${config.width}px;height:${config.height}px;overflow:hidden`;
  root.appendChild(host);
  const reactRoot: Root = createRoot(host);
  let shown = -1;
  const draw = (frame: number) => {
    const f = Math.min(total - 1, Math.max(0, Math.round(frame)));
    if (f === shown) return;
    shown = f;
    flushSync(() => reactRoot.render(<FrameProvider frame={f} config={config}>{tree}</FrameProvider>));
  };

  const gsap = (window as unknown as { gsap?: Gsap }).gsap;
  if (!gsap) throw new Error("DC.mount: GSAP is not loaded. The page loads vendor/gsap.min.js before dc-kit.js.");
  // The tween writes the frame number into an accessor, so every seek draws, also a seek with events suppressed (GSAP's
  // default for seek()). lazy: false draws at once instead of on the next GSAP tick.
  let value = 0;
  const state = {
    get f() {
      return value;
    },
    set f(v: number) {
      value = v;
      draw(v);
    },
  };
  const tl = gsap.timeline({ paused: true });
  tl.to(state, { f: total - 1, duration: total / fps, ease: "none", lazy: false }, 0);
  draw(0);
  for (const fn of animations) fn(tl, scene);
  current = { timeline: tl, draw, scene };
  return tl;
}

/** Props for the element with this id that HTML cannot hold (functions, scripts). Call before DC.mount, in scene.js. */
export function props(id: string, values: AnyProps): void {
  propsById[id.replace(/^#/, "")] = { ...(propsById[id.replace(/^#/, "")] ?? {}), ...values };
}

/** A part written in scene.js, used in the markup as <x-name>. */
export function component(name: string, fn: Component): void {
  if (!/^[A-Z][A-Za-z0-9]*$/.test(name)) throw new Error(`DC.component: "${name}" must be PascalCase, like MyPart.`);
  custom[name] = fn;
}

/** GSAP tweens of the scene, added to the scene timeline when it is made. Use positions in seconds. */
export function animate(fn: (tl: GsapTimeline, scene: SceneProps) => void): void {
  animations.push(fn);
}

/** For the layout checks: draws `frame` and reads where the text is. */
export function probe(frame?: number) {
  if (current && typeof frame === "number") current.draw(frame);
  return collectProbe();
}

export const api = {
  mount,
  props,
  component,
  animate,
  probe,
  tags,
  h: React.createElement,
  /** JSX-like markup in plain JavaScript, no build step: html`<${Window} title="Acme">...</${Window}>`. */
  html: htm.bind(React.createElement),
  React,
  kit: Kit,
  stageshow: Stageshow,
  frame: Frame,
};
