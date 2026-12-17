import { describe, expect, it } from 'vitest';
import { briefTextFromRange, defaultBranchRange, isSafeRange, readGitRange, type GitExec } from '../../src/ui/gitRange';
import { appHtml, csp, esc, makeNonce, setupHtml } from '../../src/ui/webviewHtml';

describe('webview html', () => {
  it('CSP forbids everything except nonce scripts and the webview origin', () => {
    const c = csp('vscode-webview://abc', 'N0NCE');
    expect(c).toContain("default-src 'none'");
    expect(c).toContain("script-src 'nonce-N0NCE'");
    expect(c).not.toContain('unsafe-inline');
    expect(c).not.toContain('unsafe-eval');
    expect(c).not.toMatch(/https?:\/\//);
  });

  it('nonces are unique and unguessable length', () => {
    const a = makeNonce();
    expect(a.length).toBeGreaterThanOrEqual(20);
    expect(makeNonce()).not.toBe(a);
  });

  it('loads the built app with a nonce on the script', () => {
    const html = appHtml({ cspSource: 'S', nonce: 'N', mode: 'panel', jobId: 'j1', title: 't', scriptUri: 'u/index.js', styleUri: 'u/index.css' });
    expect(html).toContain('<script type="module" nonce="N" src="u/index.js">');
    expect(html).toContain('href="u/index.css"');
    expect(html).toContain('data-mode="panel"');
    expect(html).toContain('data-job-id="j1"');
  });

  it('shows one plain message, and runs no script, when dist/webview/index.js is missing', () => {
    const html = appHtml({ cspSource: 'S', nonce: 'N', mode: 'storyboard', jobId: 'j1', title: 'x' });
    expect(html).toContain('role="alert"');
    expect(html).toContain('dist/webview/index.js');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('src=');
  });

  it('escapes titles and ids', () => {
    const html = appHtml({ cspSource: 'S', nonce: 'N', mode: 'panel', jobId: '"><script>x</script>', title: '<b>&', scriptUri: 'u.js' });
    expect(html).not.toContain('<script>x</script>');
    expect(html).toContain('&lt;b&gt;&amp;');
    expect(esc(`'"`)).toBe('&#39;&quot;');
  });

  it('setup page lists items with install and copy buttons only for what is not passing', () => {
    const html = setupHtml(
      {
        ready: false,
        items: [
          { id: 'node', label: 'Node', state: 'pass', required: true, detail: 'v22' },
          { id: 'runtime', label: 'Runtime', state: 'fail', required: true, detail: 'missing <x>', fixAction: 'installRuntime', fixCommand: 'npm i "x"' }
        ]
      },
      undefined,
      'S',
      'N'
    );
    expect(html).toContain('data-fix="installRuntime"');
    expect(html).toContain('data-copy="npm i &quot;x&quot;"');
    expect(html).toContain('missing &lt;x&gt;');
    expect(html.match(/data-fix=/g)).toHaveLength(1);
    expect(html).toContain('Something required is missing.');
  });
});

describe('git range', () => {
  it('accepts normal ranges and refuses option-like or odd ones', () => {
    for (const ok of ['main..HEAD', 'origin/main...feature/x', 'HEAD~3..HEAD', 'abc123']) expect(isSafeRange(ok)).toBe(true);
    for (const bad of ['', '--output=x', '-p', 'a b', 'a;rm -rf', 'a|b', '$(x)', 'a\nb', 'x'.repeat(300)]) expect(isSafeRange(bad)).toBe(false);
  });

  it('reads files and commits with argument arrays', async () => {
    const calls: string[][] = [];
    const git: GitExec = (args) => {
      calls.push(args);
      return Promise.resolve(args[0] === 'diff' ? 'src/a.ts\r\nsrc/b.ts\n' : 'feat: one\nfix: two\n');
    };
    const info = await readGitRange('/repo', 'main..HEAD', git);
    expect(info).toEqual({ range: 'main..HEAD', files: ['src/a.ts', 'src/b.ts'], commits: ['feat: one', 'fix: two'] });
    expect(calls[0]).toEqual(['diff', '--name-only', 'main..HEAD', '--']);
    expect(briefTextFromRange(info)).toContain('- feat: one');
  });

  it('never runs git for an unsafe range', async () => {
    let ran = false;
    await expect(readGitRange('/repo', '--upload-pack=x', () => ((ran = true), Promise.resolve('')))).rejects.toThrow('not a valid git range');
    expect(ran).toBe(false);
  });

  it('picks the first base branch that exists', async () => {
    const git: GitExec = (args) => (args.includes('main^{commit}') ? Promise.resolve('') : Promise.reject(new Error('no')));
    expect(await defaultBranchRange('/r', git)).toBe('main..HEAD');
    expect(await defaultBranchRange('/r', () => Promise.reject(new Error('no')))).toBeUndefined();
  });
});
