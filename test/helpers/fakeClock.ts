export interface FakeClock {
  now(): Date;
  iso(): string;
  advance(ms: number): void;
}

/** A clock the test controls. Starts at 2026-01-01T00:00:00Z. */
export function makeFakeClock(startIso = '2026-01-01T00:00:00.000Z'): FakeClock {
  let t = Date.parse(startIso);
  return {
    now: () => new Date(t),
    iso: () => new Date(t).toISOString(),
    advance: (ms: number) => {
      t += ms;
    }
  };
}
