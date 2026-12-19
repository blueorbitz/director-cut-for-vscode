// Full example scenes the scene builder can ask for with get_example. They live in skills/scene-builder/examples as
// .tsx.txt files (so the host build and the tests treat them as text), and the runtime tests type-check each one.
import dashboard from '../../../skills/scene-builder/examples/faux-dashboard.tsx.txt';
import form from '../../../skills/scene-builder/examples/faux-form.tsx.txt';
import table from '../../../skills/scene-builder/examples/faux-table.tsx.txt';
import record from '../../../skills/scene-builder/examples/record.tsx.txt';

export const SCENE_EXAMPLES: Readonly<Record<string, string>> = { table, form, dashboard, record };

export const EXAMPLE_NAMES = Object.keys(SCENE_EXAMPLES);
