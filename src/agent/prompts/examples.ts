// Full example scenes the scene builder can ask for with get_example. They live in skills/scene-builder/examples as
// <name>.html.txt (the scene markup) and <name>.js.txt (scene.js) files, so the host build and the tests treat them as
// text, and the runtime tests render each one with HyperFrames.
import dashboardHtml from '../../../skills/scene-builder/examples/faux-dashboard.html.txt';
import dashboardJs from '../../../skills/scene-builder/examples/faux-dashboard.js.txt';
import formHtml from '../../../skills/scene-builder/examples/faux-form.html.txt';
import formJs from '../../../skills/scene-builder/examples/faux-form.js.txt';
import tableHtml from '../../../skills/scene-builder/examples/faux-table.html.txt';
import tableJs from '../../../skills/scene-builder/examples/faux-table.js.txt';
import recordHtml from '../../../skills/scene-builder/examples/record.html.txt';
import recordJs from '../../../skills/scene-builder/examples/record.js.txt';

export interface SceneExample {
  /** sceneHtml */
  html: string;
  /** sceneJs */
  js: string;
}

export const SCENE_EXAMPLE_FILES: Readonly<Record<string, SceneExample>> = {
  table: { html: tableHtml, js: tableJs },
  form: { html: formHtml, js: formJs },
  dashboard: { html: dashboardHtml, js: dashboardJs },
  record: { html: recordHtml, js: recordJs }
};

/** One text per example: both files, each in its own fenced block, as get_example returns them. */
export const SCENE_EXAMPLES: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(SCENE_EXAMPLE_FILES).map(([name, ex]) => [name, `sceneHtml:\n\`\`\`html\n${ex.html.trimEnd()}\n\`\`\`\n\nsceneJs:\n\`\`\`js\n${ex.js.trimEnd()}\n\`\`\`\n`])
);

export const EXAMPLE_NAMES = Object.keys(SCENE_EXAMPLES);
