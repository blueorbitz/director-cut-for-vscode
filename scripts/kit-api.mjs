// Writes src/agent/prompts/kit-api.md: every kit and Stageshow part the scene builder may use, as the tag it writes in
// scene.html (`<dc-camera>`, `<ss-window>`) with its attributes, and every helper as it is reached from scene.js
// (`DC.kit.useTyped`). The scene builder cannot read the kit in a user's project (the runtime folder is off limits to
// the model), so without this it guesses attributes.
//
//   node scripts/kit-api.mjs [path to a node_modules that has react and its types]
//
// Default node_modules: the extension's own (React and its types are dev dependencies there).
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const nm = [process.argv[2], path.join(root, 'node_modules')].find((p) => p && existsSync(path.join(p, '@types', 'react')));
if (!nm) {
  console.error('No node_modules with @types/react found. Run npm install in the extension, or pass a path.');
  process.exit(1);
}

const ENTRIES = [
  { name: 'kit', tag: 'dc-', global: 'DC.kit', file: path.join(root, 'runtime', 'src', 'kit', 'index.ts') },
  { name: 'Stageshow', tag: 'ss-', global: 'DC.stageshow', file: path.join(root, 'runtime', 'src', 'stageshow', 'kit', 'index.ts') }
];
/** `CardStage` -> `card-stage`, the same rule DC.mount uses (runtime/src/mount.tsx). */
const kebab = (n) => n.replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/([A-Z])([A-Z][a-z])/g, '$1-$2').toLowerCase();

const program = ts.createProgram(
  ENTRIES.map((e) => e.file),
  {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    jsx: ts.JsxEmit.ReactJSX,
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    esModuleInterop: true,
    allowImportingTsExtensions: true,
    baseUrl: root,
    paths: { '*': [path.join(nm, '@types', '*'), path.join(nm, '*')] },
    typeRoots: [path.join(nm, '@types')]
  }
);
const checker = program.getTypeChecker();
const flags = ts.TypeFormatFlags.NoTruncation | ts.TypeFormatFlags.UseSingleQuotesForStringLiteralType | ts.TypeFormatFlags.InTypeAlias;
const MAX = 1200;
const clip = (s) => (s.length > MAX ? `${s.slice(0, MAX)} ...` : s);
const tidy = (s) =>
  s
    .replace(/\s+/g, ' ')
    .replace(/import\("[^"]+"\)\./g, '')
    .replace(/string \| number \| boolean \| ReactElement<any, string \| JSXElementConstructor<any>> \| Iterable<ReactNode> \| ReactPortal/g, 'ReactNode')
    .replace(/string \| number \| bigint \| boolean \| ReactElement<unknown, string \| JSXElementConstructor<any>> \| Iterable<ReactNode> \| ReactPortal \| Promise<AwaitedReactNode>/g, 'ReactNode')
    .replace(/children\??: ReactNode/g, 'children?: markup inside the tag');
const str = (t) => tidy(checker.typeToString(t, undefined, flags));

// Props React adds to every element: not worth listing.
const DOM_PROP =
  /^(on[A-Z]|aria-|dangerously|suppress|content$|datatype|inlist|prefix|property|rel$|resource|rev$|typeof|vocab|autoCapitalize|autoCorrect|autoSave|autoFocus|radioGroup|enterKeyHint|translate|nonce|inputMode|is$|item[A-Z]|results|security|unselectable|popover|exportparts|part$|slot$|tabIndex|accessKey|dir$|draggable|hidden$|lang$|spellCheck|contextMenu|defaultChecked|defaultValue|about$|role$|inert$|contentEditable)/;

/** One level of members, so a named props type shows its fields. */
function expand(t, where) {
  if (t.isUnion() && t.types.every((x) => x.isStringLiteral())) return str(t);
  const props = checker.getPropertiesOfType(t);
  if (props.length === 0 || props.length > 400 || t.getCallSignatures().length > 0) return str(t);
  const shown = props.filter((p) => !DOM_PROP.test(p.name));
  const parts = shown.map((p) => {
    const pt = checker.getTypeOfSymbolAtLocation(p, p.valueDeclaration ?? where);
    const opt = (p.flags & ts.SymbolFlags.Optional) !== 0;
    return `${p.name}${opt ? '?' : ''}: ${str(checker.getNonNullableType(pt))}`;
  });
  const more = shown.length < props.length ? ' (plus the standard HTML attributes)' : '';
  return `{ ${parts.join('; ')} }${more}`;
}

function describe(sym, e) {
  const s = sym.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(sym) : sym;
  const decl = s.valueDeclaration ?? s.declarations?.[0];
  if (!decl) return undefined;
  if (s.flags & (ts.SymbolFlags.TypeAlias | ts.SymbolFlags.Interface) && !(s.flags & ts.SymbolFlags.Value)) {
    return `type ${sym.name} = ${clip(expand(checker.getDeclaredTypeOfSymbol(s), decl))}`;
  }
  const type = checker.getTypeOfSymbolAtLocation(s, decl);
  const sigs = type.getCallSignatures();
  if (sigs.length > 0) {
    const ps = sigs[0].getParameters();
    if (/^[A-Z]/.test(sym.name)) {
      const p0 = ps[0];
      const pt = p0 ? checker.getTypeOfSymbolAtLocation(p0, p0.valueDeclaration ?? decl) : undefined;
      return `<${e.tag}${kebab(sym.name)}> (${e.global}.${sym.name}) attributes: ${clip(pt ? expand(pt, decl) : '{}')}`;
    }
    const params = ps.map((p) => `${p.name}: ${str(checker.getTypeOfSymbolAtLocation(p, p.valueDeclaration ?? decl))}`);
    return `${e.global}.${sym.name}(${clip(params.join(', '))})`;
  }
  return `${e.global}.${sym.name}: ${clip(str(type))}`;
}

const out = [
  '# Kit reference (generated by scripts/kit-api.mjs, do not edit)',
  '',
  'Each part is a tag you write in scene.html: `dc-` for the kit, `ss-` for Stageshow. Its attributes are the names',
  'listed, in kebab case (`sidebarWidth` is `sidebar-width`). Write a number, true, a list or an object as JSON',
  "(`scale=\"1.4\"`, `items='[{\"icon\":\"check\",\"text\":\"Fast\"}]'`). `$scene.events` or `$data.rows` reads a",
  'value from the scene props or the scene data. In scene.js the same part is `DC.kit.Name` or `DC.stageshow.Name`,',
  'used in a `DC.html` template with the props as written. Optional attributes end in `?`. Use only these names.',
  ''
];
for (const e of ENTRIES) {
  const sf = program.getSourceFile(e.file);
  if (!sf) throw new Error(`cannot read ${e.file}`);
  const mod = checker.getSymbolAtLocation(sf);
  const exports = mod ? checker.getExportsOfModule(mod) : [];
  out.push(`## ${e.name} (${e.tag}*, ${e.global})`, '');
  for (const sym of [...exports].sort((a, b) => a.name.localeCompare(b.name))) {
    // 	ype WindowProps repeats the attributes of <ss-window> listed above it.
    if (/Props$/.test(sym.name) && exports.some((x) => x.name === sym.name.replace(/Props$/, ''))) continue;
    const line = describe(sym, e);
    if (line) out.push(`- ${line}`);
  }
  out.push('');
}
const target = path.join(root, 'src', 'agent', 'prompts', 'kit-api.md');
// Children are the markup inside the tag. Parts that read the scene get these props by themselves (DC.mount sceneDefaults).
const text = out
  .join('\n')
  .replace(/children(\??): ReactNode/g, 'children$1: the markup inside the tag')
  .replace(/(<dc-scene-frame>[^\n]*?)scene: SceneProps; /, '$1scene: filled in for you; ')
  .replace(/(<dc-recorded-clip>[^\n]*?)src: string; maskRegions\?: MaskRegion\[\]; /, '$1src and maskRegions: filled in from the clip; ')
  .replace(/(<dc-captions>[^\n]*?)cues: Cue\[\]/, '$1cues: filled in from the narration');
writeFileSync(target, text, 'utf8');
console.log(`wrote ${path.relative(root, target)} (${out.length} lines)`);
