import { existsSync, statSync } from 'node:fs';
import path from 'node:path';

const isWin = process.platform === 'win32';

function isFile(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

/** Finds an executable named `name` on PATH (adds .exe, .cmd on Windows). */
export function findOnPath(name: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const dirs = (env.PATH ?? env.Path ?? '').split(path.delimiter).filter(Boolean);
  const exts = isWin ? ['.exe', '.cmd', '.bat', ''] : [''];
  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = path.join(dir.replace(/^"|"$/g, ''), name + ext);
      if (isFile(candidate)) return candidate;
    }
  }
  return undefined;
}

/**
 * The Node binary used to run the runtime scripts. Inside VS Code process.execPath is Electron,
 * so it is only used when it is really node.
 */
export function resolveNode(configured?: string): string | undefined {
  if (configured && isFile(configured)) return configured;
  const fromEnv = process.env.DIRECTOR_CUT_NODE;
  if (fromEnv && isFile(fromEnv)) return fromEnv;
  if (/^node(\.exe)?$/i.test(path.basename(process.execPath))) return process.execPath;
  return findOnPath('node');
}

export interface NpmInvocation {
  cmd: string;
  /** Arguments to put before the npm arguments. */
  prefix: string[];
}

/** npm without a shell: node + npm-cli.js next to node. On Windows npm.cmd cannot be spawned without a shell. */
export function resolveNpm(nodePath: string): NpmInvocation | undefined {
  const dir = path.dirname(nodePath);
  const candidates = [
    path.join(dir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.join(dir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.join(dir, '..', 'node_modules', 'npm', 'bin', 'npm-cli.js')
  ];
  try {
    const onPath = findOnPath('npm');
    if (onPath) {
      const d = path.dirname(onPath);
      candidates.push(path.join(d, 'node_modules', 'npm', 'bin', 'npm-cli.js'), path.join(d, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'));
    }
  } catch {
    // ignore
  }
  for (const c of candidates) {
    if (existsSync(c)) return { cmd: nodePath, prefix: [path.resolve(c)] };
  }
  if (!isWin) {
    const npm = findOnPath('npm');
    if (npm) return { cmd: npm, prefix: [] };
  }
  return undefined;
}

// ---- layout of the runtime folder (everything lives inside runtimeRoot)

export const runtimeFile = (root: string): string => path.join(root, 'runtime.json');
export const browsersDir = (root: string): string => path.join(root, 'browsers');
export const tmpDir = (root: string): string => path.join(root, 'tmp');
export const npmCacheDir = (root: string): string => path.join(root, '.npm-cache');
export const piperDir = (root: string): string => path.join(root, 'piper');
export const piperBinary = (root: string): string => path.join(piperDir(root), 'piper', isWin ? 'piper.exe' : 'piper');
export const piperVoiceModel = (root: string, voice: string): string => path.join(piperDir(root), 'voices', `${voice}.onnx`);
export const ffmpegBinary = (root: string): string => path.join(root, 'ffmpeg', isWin ? 'ffmpeg.exe' : 'ffmpeg');

/** Piper voice file for a config value: an .onnx path (absolute or workspace-relative) or a voice name installed under piper/voices. */
export function piperModelFile(runtimeRoot: string, workspaceRoot: string, model: string): string {
  if (path.isAbsolute(model) || /\.onnx$/i.test(model)) return path.resolve(workspaceRoot, model);
  return piperVoiceModel(runtimeRoot, model);
}

/** One PowerShell literal. Single quotes do not expand $(...) or backticks; a quote character (curly ones too) is doubled. */
export function psQuote(s: string): string {
  return `'${s.replace(/[\r\n]+/g, ' ').replace(/(['\u2018\u2019\u201a\u201b])/g, '$1$1')}'`;
}

/** One POSIX shell literal. */
export function shQuote(s: string): string {
  return `'${s.replace(/[\r\n]+/g, ' ').replace(/'/g, `'\\''`)}'`;
}

/** Shell line for the person's terminal: PowerShell has no `&&` on Windows PowerShell 5. The folder is quoted so a hostile name runs nothing. */
export function shellLine(folder: string, ...steps: string[]): string {
  return isWin ? [`Set-Location ${psQuote(folder)}`, ...steps].join('; ') : [`cd ${shQuote(folder)}`, ...steps].join(' && ');
}
