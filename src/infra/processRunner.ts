import { spawn, type ChildProcess } from 'node:child_process';
import { redact } from '../core/redact';
import type { Logger } from '../core/ports';

export interface RunSpec {
  /** Executable. Never a shell string. */
  cmd: string;
  args: string[];
  cwd?: string;
  /** Merged over process.env. A value of undefined removes the variable. */
  env?: Record<string, string | undefined>;
  signal?: AbortSignal;
  /** Called for every complete stdout line. */
  onLine?: (line: string) => void;
  /** Called for every stdout line that parses as a JSON object. */
  onJson?: (obj: Record<string, unknown>) => void;
  /** Called for every complete stderr line. */
  onStderr?: (line: string) => void;
  /** Secret values to mask in logs on top of the pattern redaction. */
  secrets?: string[];
  /** Text written to stdin, then stdin is closed. Without it stdin stays open for `RunningProcess.write`. */
  stdinText?: string;
  /** Lines kept for the tails. Default 40. */
  tailLines?: number;
  /** Prefix for log lines. */
  label?: string;
}

export interface RunResult {
  /** Exit code, or null when the process was killed by a signal or by abort. */
  code: number | null;
  stdoutTail: string;
  stderrTail: string;
  aborted: boolean;
}

export interface RunningProcess {
  pid: number | undefined;
  /** Writes one line to the child's stdin. */
  writeLine(line: string): void;
  closeStdin(): void;
  /** Kills the whole process tree. */
  kill(): Promise<void>;
  done: Promise<RunResult>;
}

class Tail {
  private readonly lines: string[] = [];
  constructor(private readonly max: number) {}
  push(line: string): void {
    this.lines.push(line.length > 2000 ? line.slice(0, 2000) + '...' : line);
    if (this.lines.length > this.max) this.lines.shift();
  }
  text(): string {
    return this.lines.join('\n');
  }
}

function lineSplitter(onLine: (line: string) => void): { write(chunk: Buffer | string): void; end(): void } {
  let buf = '';
  return {
    write(chunk) {
      buf += chunk.toString();
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) {
        onLine(buf.slice(0, i).replace(/\r$/, ''));
        buf = buf.slice(i + 1);
      }
    },
    end() {
      if (buf.length > 0) onLine(buf.replace(/\r$/, ''));
      buf = '';
    }
  };
}

/** Ends a process and every process it started. Resolves when the kill command returned. */
export function killTree(child: ChildProcess): Promise<void> {
  const pid = child.pid;
  if (pid === undefined) return Promise.resolve();
  if (process.platform === 'win32') {
    return new Promise<void>((resolve) => {
      const k = spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { shell: false, stdio: 'ignore', windowsHide: true });
      k.on('error', () => {
        try {
          child.kill('SIGKILL');
        } catch {
          // already gone
        }
        resolve();
      });
      k.on('close', () => resolve());
    });
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    try {
      child.kill('SIGKILL');
    } catch {
      // already gone
    }
  }
  return Promise.resolve();
}

export class ProcessRunner {
  constructor(private readonly log?: Logger) {}

  /** Starts a process. `done` resolves with the exit code; it never rejects for a non-zero exit. */
  start(spec: RunSpec): RunningProcess {
    const secrets = spec.secrets ?? [];
    const tag = spec.label ?? spec.cmd;
    const say = (level: 'debug' | 'info' | 'warn', text: string): void => {
      this.log?.[level](redact(`[${tag}] ${text}`, secrets));
    };
    const outTail = new Tail(spec.tailLines ?? 40);
    const errTail = new Tail(spec.tailLines ?? 40);
    let aborted = false;

    if (spec.signal?.aborted) {
      const result: RunResult = { code: null, stdoutTail: '', stderrTail: '', aborted: true };
      return { pid: undefined, writeLine() {}, closeStdin() {}, kill: () => Promise.resolve(), done: Promise.resolve(result) };
    }

    const env: NodeJS.ProcessEnv = { ...process.env };
    for (const [k, v] of Object.entries(spec.env ?? {})) {
      if (v === undefined) delete env[k];
      else env[k] = v;
    }
    say('debug', `spawn ${spec.cmd} ${spec.args.map((a) => JSON.stringify(a)).join(' ')}`);
    const child = spawn(spec.cmd, spec.args, {
      cwd: spec.cwd,
      env,
      shell: false,
      windowsHide: true,
      detached: process.platform !== 'win32',
      stdio: ['pipe', 'pipe', 'pipe']
    });
    child.stdin.on('error', () => {
      // the child closed stdin first: nothing to do
    });
    if (spec.stdinText !== undefined) child.stdin.end(spec.stdinText);

    const handleOut = (line: string): void => {
      outTail.push(line);
      say('debug', line);
      spec.onLine?.(line);
      if (spec.onJson && line.startsWith('{')) {
        try {
          const parsed: unknown = JSON.parse(line);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) spec.onJson(parsed as Record<string, unknown>);
        } catch {
          // not JSON: plain log line
        }
      }
    };
    const handleErr = (line: string): void => {
      errTail.push(line);
      say('debug', line);
      spec.onStderr?.(line);
    };
    const so = lineSplitter(handleOut);
    const se = lineSplitter(handleErr);
    child.stdout.on('data', (c: Buffer) => so.write(c));
    child.stderr.on('data', (c: Buffer) => se.write(c));

    const kill = async (): Promise<void> => {
      await killTree(child);
    };
    const onAbort = (): void => {
      aborted = true;
      say('info', 'abort: killing process tree');
      void kill();
    };
    spec.signal?.addEventListener('abort', onAbort, { once: true });

    const done = new Promise<RunResult>((resolve) => {
      let finished = false;
      const finish = (code: number | null): void => {
        if (finished) return;
        finished = true;
        spec.signal?.removeEventListener('abort', onAbort);
        so.end();
        se.end();
        say('debug', `exit ${String(code)}${aborted ? ' (aborted)' : ''}`);
        resolve({ code: aborted ? null : code, stdoutTail: outTail.text(), stderrTail: errTail.text(), aborted });
      };
      child.on('error', (err) => {
        errTail.push(`spawn failed: ${err.message}`);
        say('warn', `spawn failed: ${err.message}`);
        finish(-1);
      });
      // 'close' waits for the pipes; a surviving grandchild could hold them, so 'exit' also ends after a short grace.
      child.on('exit', (code) => {
        setTimeout(() => finish(code), 1500).unref();
      });
      child.on('close', (code) => finish(code));
    });

    return {
      pid: child.pid,
      writeLine(line: string) {
        if (child.stdin.writable) child.stdin.write(line + '\n');
      },
      closeStdin() {
        if (child.stdin.writable) child.stdin.end();
      },
      kill,
      done
    };
  }

  run(spec: RunSpec): Promise<RunResult> {
    if (spec.stdinText === undefined) spec = { ...spec, stdinText: '' };
    return this.start(spec).done;
  }
}
