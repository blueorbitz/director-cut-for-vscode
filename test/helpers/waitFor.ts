// Waits for a condition instead of sleeping a fixed time, so a slow machine (or a parallel test run) cannot make a test flaky.
export async function waitFor(condition: () => boolean | Promise<boolean>, what = 'a condition', timeoutMs = 20_000): Promise<void> {
  const start = Date.now();
  while (!(await condition())) {
    if (Date.now() - start > timeoutMs) throw new Error(`timed out after ${timeoutMs} ms waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}
