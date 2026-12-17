// TEST ONLY. What the scripted model "writes": storyboards and valid Scene.tsx files for the Remotion kit.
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
  typefail: [faux('bad', 'A scene with a type error', 'This scene never type checks.', 3), faux('ok', 'A good scene', 'This one is fine.', 3), card('fin', 'Finish', 'Finish.', 3)]
};

const HEAD = `import React from "react";
import { AbsoluteFill } from "remotion";
import { Card, SceneFrame, Callout, FauxCursor, RecordedClip, type SceneProps } from "@dc/kit";
`;

/** A valid Scene.tsx for the kit. `tag` is shown on screen so a rebuild with feedback looks different. */
function sceneTsx(kind, tag = '') {
  // A literal, never an expression like "" || x (TypeScript flags that as always falsy).
  const label = (fallback) => (tag ? JSON.stringify(tag) : fallback);
  if (kind === 'record') {
    return `${HEAD}
export default function Scene(props: SceneProps) {
  return (
    <SceneFrame scene={props}>
      <RecordedClip src={props.clip!} maskRegions={props.maskRegions}>
        <Callout text={${label('props.title')}} x={160} y={120} from={0.3} to={3} />
      </RecordedClip>
    </SceneFrame>
  );
}
`;
  }
  if (kind === 'card') {
    return `${HEAD}
export default function Scene(props: SceneProps) {
  return (
    <SceneFrame scene={props}>
      <Card title={props.title} subtitle={${label(JSON.stringify("Director's Cut"))}} brand={props.brand} />
    </SceneFrame>
  );
}
`;
  }
  return `${HEAD}
export default function Scene(props: SceneProps) {
  return (
    <SceneFrame scene={props}>
      <AbsoluteFill style={{ background: "#f4f6fa", alignItems: "center", justifyContent: "center" }}>
        <div style={{ width: 1200, height: 640, background: "#fff", borderRadius: 18, boxShadow: "0 20px 60px rgba(0,0,0,.18)", padding: 48, fontSize: 44, color: "#1b2330" }}>
          {props.title}
          <div style={{ fontSize: 28, marginTop: 24, color: "#5b6676" }}>{${label(JSON.stringify('Faux screen'))}}</div>
        </div>
        <Callout text="Look here" x={900} y={300} from={0.3} to={2.5} />
        <FauxCursor path={[{ t: 0, x: 300, y: 300 }, { t: 1, x: 900, y: 420, click: true }]} />
      </AbsoluteFill>
    </SceneFrame>
  );
}
`;
}

/** The same scene with a deliberate type error (a number where a string is required). */
function brokenSceneTsx() {
  return `${HEAD}
export default function Scene(props: SceneProps) {
  const title: string = 42;
  return (
    <SceneFrame scene={props}>
      <Card title={title} subtitle="broken" brand={props.brand} />
    </SceneFrame>
  );
}
`;
}

module.exports = { STORYBOARDS, sceneTsx, brokenSceneTsx };
