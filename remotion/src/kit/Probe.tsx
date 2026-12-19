import { useEffect } from "react";
import { continueRender, delayRender } from "remotion";

export interface ProbeText {
  /** the text, at most 80 characters */
  t: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** font size in frame pixels (the computed size times the scale the element is drawn at) */
  fs: number;
  color: string;
}

export interface ProbeData {
  size: { w: number; h: number };
  texts: ProbeText[];
  /** how many elements carry each live-detail mark: caret, skeleton, toast, stagger, ripple, spotlight */
  marks: Record<string, number>;
  /** the app window (a Stageshow Window), when there is one */
  window?: { x: number; y: number; w: number; h: number };
  /** the faux cursor, when there is one */
  cursor?: { x: number; y: number; click: boolean };
  /** elements with data-dc-id, with their boxes */
  ids: Array<{ id: string; x: number; y: number; w: number; h: number }>;
}

const MARKS: Record<string, string> = {
  caret: "[data-dc-caret]",
  skeleton: "[data-dc-skeleton]",
  toast: "[data-dc-toast]",
  stagger: "[data-dc-stagger]",
  ripple: "[data-dc-ripple]",
  spotlight: "[data-dc-spotlight]",
};

const box = (r: DOMRect) => ({ x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) });

/** Reads the rendered page: where the text is, how big, and which live details are on screen. */
export function collectProbe(): ProbeData {
  const texts: ProbeText[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node && texts.length < 150; node = walker.nextNode()) {
    const s = (node.nodeValue ?? "").replace(/\s+/g, " ").trim();
    const el = node.parentElement;
    if (!s || !el || /^(SCRIPT|STYLE|NOSCRIPT)$/.test(el.tagName)) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || cs.display === "none" || Number(cs.opacity) === 0) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const r = range.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    const drawn = el.offsetWidth > 0 ? el.getBoundingClientRect().width / el.offsetWidth : 1;
    texts.push({ t: s.slice(0, 80), ...{ x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }, fs: Math.round(parseFloat(cs.fontSize) * (drawn || 1) * 10) / 10, color: cs.color });
  }
  const marks: Record<string, number> = {};
  for (const [name, sel] of Object.entries(MARKS)) marks[name] = document.querySelectorAll(sel).length;
  const data: ProbeData = { size: { w: window.innerWidth, h: window.innerHeight }, texts, marks, ids: [] };
  const win = document.querySelector(".ss-window");
  if (win) data.window = box(win.getBoundingClientRect());
  const cur = document.querySelector("[data-dc-cursor]");
  if (cur) {
    const r = cur.getBoundingClientRect();
    data.cursor = { x: Math.round(r.x), y: Math.round(r.y), click: cur.getAttribute("data-dc-click") === "true" };
  }
  document.querySelectorAll("[data-dc-id]").forEach((e) => {
    if (data.ids.length < 60) data.ids.push({ id: e.getAttribute("data-dc-id") ?? "", ...box(e.getBoundingClientRect()) });
  });
  return data;
}

/**
 * Mounted by SceneFrame when props.probe is true (only the layout checks set it). After the page has settled it logs one
 * line, `DCPROBE {json}`, which the check script reads from the browser console. It draws nothing.
 */
export const Probe: React.FC = () => {
  useEffect(() => {
    const handle = delayRender("probe");
    const id = setTimeout(() => {
      try {
        console.log("DCPROBE " + JSON.stringify(collectProbe()));
      } finally {
        continueRender(handle);
      }
    }, 80);
    return () => clearTimeout(id);
  }, []);
  return null;
};
