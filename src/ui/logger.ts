// Wraps the LogOutputChannel as the core Logger. Every line passes through redact() (R20).
// `level` is the setting directorsCut.logLevel, read on every line: lines below it are dropped. The channel's own
// level (VS Code's "Set Log Level") still applies on top.
import type * as vscode from 'vscode';
import type { Logger } from '../core/ports';
import type { Redactor } from '../core/redact';

export type LogLevelName = 'error' | 'warn' | 'info' | 'debug';
const RANK: Record<LogLevelName, number> = { error: 0, warn: 1, info: 2, debug: 3 };

export function parseLogLevel(value: unknown): LogLevelName {
  return typeof value === 'string' && value in RANK ? (value as LogLevelName) : 'info';
}

export function createLogger(channel: vscode.LogOutputChannel, redactor: Redactor, level: () => LogLevelName = () => 'info'): Logger {
  const on = (l: LogLevelName): boolean => RANK[l] <= RANK[level()];
  return {
    debug: (m) => on('debug') && channel.debug(redactor.redact(m)),
    info: (m) => on('info') && channel.info(redactor.redact(m)),
    warn: (m) => on('warn') && channel.warn(redactor.redact(m)),
    error: (m) => on('error') && channel.error(redactor.redact(m))
  };
}
