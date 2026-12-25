// Pure math of the frame module: no React, so the extension's tests and the kit share it.

export type Extrapolate = "extend" | "clamp" | "identity";

export interface InterpolateOptions {
  extrapolateLeft?: Extrapolate;
  extrapolateRight?: Extrapolate;
  easing?: (t: number) => number;
}

/**
 * Maps `input` from `inputRange` onto `outputRange`, piece by piece. Both ranges have the same length (two or more) and
 * the input range goes up. Outside the range the value is extended along the end piece, clamped to the end value, or
 * returned as it came in ("identity"). The default is "extend".
 */
export function interpolate(input: number, inRange: readonly number[], outRange: readonly number[], options: InterpolateOptions = {}): number {
  const inputRange = inRange;
  const outputRange = outRange;
  const at = (r: readonly number[], i: number): number => r[i] as number;
  if (inputRange.length !== outputRange.length) throw new Error("interpolate: inputRange and outputRange must have the same length");
  if (inputRange.length < 2) throw new Error("interpolate: the ranges need at least two values");
  for (let i = 1; i < inputRange.length; i++) {
    if (!(at(inputRange, i) > at(inputRange, i - 1))) throw new Error("interpolate: inputRange must go up");
  }
  const last = inputRange.length - 1;
  const left = options.extrapolateLeft ?? "extend";
  const right = options.extrapolateRight ?? "extend";
  if (input < at(inputRange, 0)) {
    if (left === "clamp") return at(outputRange, 0);
    if (left === "identity") return input;
  }
  if (input > at(inputRange, last)) {
    if (right === "clamp") return at(outputRange, last);
    if (right === "identity") return input;
  }
  let i = 1;
  while (i < last && input > at(inputRange, i)) i++;
  const a = at(inputRange, i - 1);
  const b = at(inputRange, i);
  let t = (input - a) / (b - a);
  if (options.easing) t = options.easing(t);
  return at(outputRange, i - 1) + t * (at(outputRange, i) - at(outputRange, i - 1));
}

/** A number from a seed: the same seed always gives the same value in [0, 1). */
export function random(seed: number | string): number {
  const s = String(seed);
  let h = 1779033703 ^ s.length;
  for (let i = 0; i < s.length; i++) {
    h = Math.imul(h ^ s.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
