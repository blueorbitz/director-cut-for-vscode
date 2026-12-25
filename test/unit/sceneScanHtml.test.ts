// The safety scan of a HyperFrames scene: scene.html and scene.js (HyperFrames design 6, R7.4, R7.5).
import { describe, expect, it } from 'vitest';
import { describeScan, scanScene, scanSceneHtml, scriptSyntaxIssues } from '../../src/agent/sceneScan';

const GOOD_HTML = `<dc-scene-frame>
  <dc-card-stage brand="$scene.brand">
    <dc-stat-card value="87%" label="Builds" style="font-size: 40px; background: url(data:image/png;base64,AAAA)"></dc-stat-card>
  </dc-card-stage>
  <!-- <script src="https://cdn.example.com/x.js"></script> is only a comment -->
</dc-scene-frame>`;

describe('scanSceneHtml', () => {
  it('passes plain markup with kit tags, $scene values and data: URLs', () => {
    expect(scanSceneHtml(GOOD_HTML)).toMatchObject({ ok: true });
  });

  it.each([
    ['<script>alert(1)</script>', '<script>'],
    ['<iframe src="x"></iframe>', 'embedded frame'],
    ['<link rel="stylesheet" href="a.css">', '<link>'],
    ['<video src="clip.webm"></video>', '<video>'],
    ['<div onclick="x()">a</div>', 'event attribute'],
    ['<img src="logo.png">', 'src or href'],
    ['<div style="background: url(a.png)"></div>', 'url()'],
    ['<img src="https://evil.example.com/a.png">', 'remote URL'],
    ['<meta http-equiv="refresh" content="0">', 'http-equiv']
  ])('refuses %s', (html, why) => {
    const s = scanSceneHtml(`<dc-scene-frame>\n${html}\n</dc-scene-frame>`);
    expect(s.ok).toBe(false);
    expect(describeScan(s)).toContain(why);
    expect(describeScan(s)).toContain('line 2');
  });

  it('finds a secret without echoing it', () => {
    const s = scanSceneHtml('<div data-x="1">\n<span title="apiKey: \'abcdef123456\'"></span></div>', []);
    expect(s.secretLines).toEqual([2]);
    expect(describeScan(s)).not.toContain('abcdef123456');
    expect(scanSceneHtml('<b>my-literal-secret-1</b>', ['my-literal-secret-1']).secretLines).toEqual([1]);
  });
});

describe('scanScene', () => {
  it('scans both files and names the file of each hit', () => {
    const s = scanScene('<dc-scene-frame></dc-scene-frame>', 'const a = 1;\nconst t = Date.now();\nsetTimeout(() => {}, 5);\nconst r = Math.random();');
    expect(s.ok).toBe(false);
    expect(s.clockHits).toEqual(['Date.now on scene.js line 2', 'setTimeout on scene.js line 3', 'Math.random (use DC.frame.random(seed)) on scene.js line 4']);
    expect(describeScan(s)).toContain('the clock, timers and Math.random are not allowed');
  });

  it('refuses import and export in scene.js, and network use', () => {
    const s = scanScene('<dc-scene-frame></dc-scene-frame>', 'import x from "y";\nexport const a = 1;\nfetch("/x");');
    expect(s.badImports).toHaveLength(2);
    expect(s.networkHits.join(' ')).toContain('fetch( on scene.js line 3');
  });

  it('passes the kind of script the examples use', () => {
    const js = 'const { html, kit } = DC;\nDC.component("A", function A() { const t = kit.useTyped("x", 1); return html`<p>${t}</p>`; });';
    expect(scanScene(GOOD_HTML, js)).toMatchObject({ ok: true });
  });
});

describe('scriptSyntaxIssues', () => {
  it('is empty for a script that compiles, and does not run it', () => {
    expect(scriptSyntaxIssues('throw new Error("never runs");')).toEqual([]);
  });
  it('gives the line of a syntax error in scene.js', () => {
    const [issue] = scriptSyntaxIssues('const a = 1;\nconst b = ;\n');
    expect(issue).toMatchObject({ file: 'scene.js', line: 2 });
    expect(issue?.message).toMatch(/SyntaxError/);
  });
  it('treats import as an error: scene.js is a plain script', () => {
    expect(scriptSyntaxIssues('import x from "y";')[0]?.message).toMatch(/SyntaxError/);
  });
});
