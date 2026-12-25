// TEST ONLY. What the scripted model "writes": storyboards and valid scenes (scene.html markup) for the kit.
// The variant of a job is a marker "#variant:<name>" in the brief text (the scripted director reads it from get_job).

const FIXTURE_STEPS = [
  { action: 'goto', url: '/' },
  { action: 'wait', ms: 600 },
  { action: 'click', selector: '#to-cart' },
  { action: 'wait', ms: 600 },
  { action: 'click', selector: '#to-checkout' },
  { action: 'wait', ms: 800 }
];

const faux = (id, title, narration, seconds = 4) => ({ id, title, kind: 'faux', seconds, narration, notes: `Shows ${title}.` });
const card = (id, title, narration, seconds = 3) => ({ id, title, kind: 'card', seconds, narration, notes: 'Closing card.' });

const STORYBOARDS = {
  main: [
    { id: 'shop', title: 'Shop the fixture app', kind: 'record', seconds: 6, narration: 'Open the shop, add an item and head to checkout.', notes: 'The cart and checkout pages.', steps: FIXTURE_STEPS },
    faux('dash', 'The dashboard', 'This is how the dashboard looks.'),
    faux('report', 'The report view', 'Reports are one click away.'),
    card('outro', 'Thanks for watching', 'That is the whole product.')
  ],
  lite: [faux('one', 'First screen', 'The first screen.', 3), faux('two', 'Second screen', 'The second screen.', 3), card('three', 'The end', 'The end.', 3), faux('four', 'Fourth screen', 'The fourth screen.', 3)],
  login: [
    { id: 'secret', title: 'The protected dashboard', kind: 'record', seconds: 5, narration: 'This page needs a login.', notes: 'The dashboard behind the login.', steps: [{ action: 'goto', url: '/dashboard' }, { action: 'wait', ms: 800 }] },
    faux('after', 'After the login', 'Everything behind the login is recorded.', 3),
    card('done', 'Done', 'Done.', 3)
  ],
  typefail: [faux('bad', 'A scene with a type error', 'This scene never passes its check.', 3), faux('ok', 'A good scene', 'This one is fine.', 3), card('fin', 'Finish', 'Finish.', 3)]
};

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** A valid scene for the kit: { sceneHtml }. `tag` is shown on screen so a rebuild with feedback looks different. */
function sceneHtml(kind, tag = '') {
  if (kind === 'record') {
    return `<dc-scene-frame>
  <dc-auto-camera>
    <dc-recorded-clip>
      <dc-callout text="${tag ? esc(tag) : '$scene.title'}" x="160" y="120" from="0.3" to="3"></dc-callout>
    </dc-recorded-clip>
  </dc-auto-camera>
</dc-scene-frame>
`;
  }
  if (kind === 'card') {
    return `<dc-scene-frame>
  <dc-card-stage brand="$scene.brand">
    <dc-title-card title="$scene.title" subtitle="${esc(tag || "Director's Cut")}"></dc-title-card>
  </dc-card-stage>
</dc-scene-frame>
`;
  }
  return `<dc-scene-frame>
  <div style="position: absolute; inset: 0; background: #f4f6fa; display: flex; align-items: center; justify-content: center">
    <div style="width: 1200px; height: 640px; background: #fff; border-radius: 18px; box-shadow: 0 20px 60px rgba(0,0,0,.18); padding: 48px; font-size: 44px; color: #1b2330">
      Faux screen
      <div style="font-size: 28px; margin-top: 24px; color: #5b6676">${esc(tag || 'Faux screen')}</div>
    </div>
  </div>
  <dc-callout text="Look here" x="900" y="300" from="0.3" to="2.5"></dc-callout>
  <dc-faux-cursor path='[{"t":0,"x":300,"y":300},{"t":1,"x":900,"y":420,"click":true}]'></dc-faux-cursor>
</dc-scene-frame>
`;
}

/** A scene whose script never compiles: the scene check reports it with its line. */
function brokenScene() {
  return { sceneHtml: '<dc-scene-frame><x-broken></x-broken></dc-scene-frame>\n', sceneJs: 'const title = ;\n' };
}

module.exports = { STORYBOARDS, sceneHtml, brokenScene };
