import React from "react";
import { useCurrentFrame, useVideoConfig } from "../../frame";
import {
  caretOn,
  hoverAmount,
  loadedState,
  pressAmount,
  staggerProgress,
  STAGGER_GAP_SECONDS,
  STAGGER_RISE_PX,
  toastState,
  typedText,
  typingEnd,
  type LoadedState,
  type PathKey,
  type Rect,
} from "./liveLogic";

/** Current time of the scene in seconds. */
function useSeconds(): number {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return frame / fps;
}

// ------------------------------------------------------------------ typing

/** The text typed so far, typing from `startSec` at `cps` characters a second (default 16). Show it with <TextCaret />. */
export function useTyped(text: string, startSec: number, cps = 16): string {
  return typedText(text, useSeconds(), startSec, cps);
}

/**
 * A blinking text caret, in the text color. Put it right after the typed text. While the text is still being typed
 * (`typingUntil`, in seconds) it stays on, so it does not blink mid-word.
 */
export const TextCaret: React.FC<{ typingUntil?: number; height?: string; color?: string }> = ({ typingUntil, height = "1.1em", color = "currentColor" }) => {
  const t = useSeconds();
  return (
    <span
      data-dc-caret
      style={{ display: "inline-block", width: 3, height, marginLeft: 2, verticalAlign: "text-bottom", background: color, opacity: caretOn(t, typingUntil) ? 1 : 0 }}
    />
  );
};

/** The time at which typing a text of `length` characters from `startSec` ends, for `<TextCaret typingUntil>`. */
export { typingEnd };

// ------------------------------------------------------------------ loading

/** A loading phase: `loading` is true until `atSec`, then `progress` goes 0 to 1 over `dur` seconds (default 0.5). */
export function useLoaded(atSec: number, dur = 0.5): LoadedState {
  return loadedState(useSeconds(), atSec, dur);
}

/** Grey placeholder bars with a moving shine, for a table or list that is still loading. */
export const Skeleton: React.FC<{ rows?: number; rowHeight?: number; gap?: number; width?: number | string; color?: string }> = ({
  rows = 4,
  rowHeight = 28,
  gap = 22,
  width = "100%",
  color = "rgba(120,126,140,0.22)",
}) => {
  const frame = useCurrentFrame();
  const shine = ((frame * 6) % 400) - 100; // percent across, deterministic
  return (
    <div data-dc-skeleton style={{ display: "flex", flexDirection: "column", gap, width }}>
      {Array.from({ length: rows }, (_, i) => (
        <div
          key={i}
          style={{
            height: rowHeight,
            width: `${i % 3 === 2 ? 62 : i % 3 === 1 ? 84 : 100}%`,
            borderRadius: rowHeight / 3,
            background: `linear-gradient(100deg, ${color} ${shine - 30}%, rgba(255,255,255,0.55) ${shine}%, ${color} ${shine + 30}%)`,
            backgroundColor: color,
          }}
        />
      ))}
    </div>
  );
};

// ------------------------------------------------------------------ stagger

/**
 * Children enter one after another: each fades in and rises 12 px, 0.06 s after the one before. `from` is the time of the
 * first, in seconds. Each child is wrapped in a block, so give it a width of its own when it needs one.
 */
export const Stagger: React.FC<{ from?: number; gap?: number; children: React.ReactNode }> = ({ from = 0, gap = STAGGER_GAP_SECONDS, children }) => {
  const t = useSeconds();
  return (
    <>
      {React.Children.toArray(children).map((child, i) => {
        const p = staggerProgress(i, t, from, gap);
        return (
          <div key={i} data-dc-stagger style={{ opacity: p, transform: `translateY(${(1 - p) * STAGGER_RISE_PX}px)` }}>
            {child}
          </div>
        );
      })}
    </>
  );
};

// ------------------------------------------------------------------ press and hover

/** 0 to 1 and back over 12 frames after `clickSec`. Use it to push a button in: `transform: scale(1 - 0.04 * press)`. */
export function usePress(clickSec: number): number {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return pressAmount(frame, Math.round(clickSec * fps));
}

/**
 * 0 to 1 while the cursor is over `rect` (pixels of the frame), easing in and out over 0.2 s. `path` is the same list of
 * keys you give <FauxCursor path={...}>. Use it for a hover highlight.
 */
export function useHover(path: readonly PathKey[], rect: Rect): number {
  return hoverAmount(path, rect, useSeconds());
}

// ------------------------------------------------------------------ toast

/** A toast that slides in at `from` seconds and leaves at `to`. Bottom right by default. Pass `style` to move it. */
export const ToastIn: React.FC<{ from: number; to: number; children: React.ReactNode; style?: React.CSSProperties }> = ({ from, to, children, style }) => {
  const t = useSeconds();
  const s = toastState(t, from, to);
  if (s.opacity <= 0) return null;
  return (
    <div
      data-dc-toast
      style={{
        position: "absolute",
        right: 96,
        bottom: 96,
        background: "#111827",
        color: "#ffffff",
        fontSize: 28,
        fontWeight: 600,
        padding: "20px 32px",
        borderRadius: 16,
        boxShadow: "0 12px 32px rgba(0,0,0,0.28)",
        opacity: s.opacity,
        transform: `translateY(${s.shift}px)`,
        ...style,
      }}
    >
      {children}
    </div>
  );
};
