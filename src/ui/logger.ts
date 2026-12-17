// Wraps the LogOutputChannel as the core Logger. Every line passes through redact() (R20).
import type * as vscode from 'vscode';
import type { Logger } from '../core/ports';
import type { Redactor } from '../core/redact';

export function createLogger(channel: vscode.LogOutputChannel, redactor: Redactor): Logger {
  return {
    debug: (m) => channel.debug(redactor.redact(m)),
    info: (m) => channel.info(redactor.redact(m)),
    warn: (m) => channel.warn(redactor.redact(m)),
    error: (m) => channel.error(redactor.redact(m))
  };
}
