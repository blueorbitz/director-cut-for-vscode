/** Colors for video content. The brand color comes from props; the rest is fixed
 *  because a video does not follow the dashboard theme. */
export const INK = "#0f172a";
export const PAPER = "#ffffff";
export const MUTED = "#64748b";
export const HIGHLIGHT = "#facc15";
export const FONT =
  'Inter, "Segoe UI", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif';

/** Readable text color for a background hex color. */
export function onColor(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return PAPER;
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luma > 150 ? INK : PAPER;
}