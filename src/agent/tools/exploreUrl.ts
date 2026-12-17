// explore_url and request_confirmation. Port of the earlier URL explorer, built on fetch instead of a
// browser: it reads the HTML the server sends, never runs scripts, never types, clicks or submits.
// Credential fields are flagged so later steps never fill them.
import path from 'node:path';
import type { Fetcher, FetchOptions, FetchResult, ToolEnv } from './env';
import { readHtml, type RawField, type RawForm, type RawPage } from './htmlSummary';
import { classifyUrl, hostOf } from '../../core/urlSafety';
import { writeJsonAtomic } from '../../core/fsAtomic';
import { ToolError, type ToolDef } from '../toolRegistry';

export const DEFAULT_MAX_PAGES = 5;
const MAX_ITEMS = 50;
const MAX_TEXT = 120;
const MAX_BODY_BYTES = 1_000_000;
const MAX_REDIRECTS = 4;
const FETCH_TIMEOUT_MS = 15000;

const CRED_AUTOCOMPLETE = /(current-password|new-password|one-time-code|cc-|webauthn)/i;
const CRED_NAME = /(pass(word|wd|code)?|pwd|secret|token|api[-_ ]?key|otp|totp|2fa|mfa|pin\b|cvv|cvc|card[-_ ]?(number|no)|ssn|private[-_ ]?key|auth)/i;
const LOGIN_ID_NAME = /(user(name)?|login|email|e-mail|account)/i;
const STATIC_EXT = /\.(png|jpe?g|gif|svg|webp|ico|pdf|zip|gz|tar|mp4|mp3|wav|css|js|json|xml|woff2?)$/i;
const RISKY_PATH = /(log-?out|sign-?out|delete|remove|unsubscribe|destroy)/i;

const clip = (v: unknown, limit = MAX_TEXT): string => {
  const s = String(v ?? '').split(/\s+/).filter(Boolean).join(' ');
  return s.length <= limit ? s : `${s.slice(0, limit - 1)}\u2026`;
};

export function originOf(url: string): string {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.hostname.toLowerCase()}${u.port ? `:${u.port}` : ''}`;
  } catch {
    return '';
  }
}

export const sameOrigin = (a: string, b: string): boolean => originOf(a) === originOf(b);

/** Absolute http(s) URL without fragment, or undefined for links we skip. */
export function normalizeLink(base: string, href: string): string | undefined {
  const h = (href ?? '').trim();
  if (!h || /^(javascript:|mailto:|tel:|data:|#)/i.test(h)) return undefined;
  try {
    const u = new URL(h, base);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return undefined;
    u.hash = '';
    return u.toString();
  } catch {
    return undefined;
  }
}

/** Only same-origin pages, no static files, no logout or delete style paths. */
export function isFollowable(startUrl: string, url: string): boolean {
  if (!sameOrigin(startUrl, url)) return false;
  let p = '';
  try {
    p = new URL(url).pathname;
  } catch {
    return false;
  }
  return !STATIC_EXT.test(p) && !RISKY_PATH.test(url);
}

export function isCredentialField(f: Pick<RawField, 'type' | 'autocomplete' | 'name' | 'id' | 'label' | 'placeholder'>, formHasPassword = false): boolean {
  const type = f.type.toLowerCase();
  if (type === 'password') return true;
  if (CRED_AUTOCOMPLETE.test(f.autocomplete)) return true;
  const hay = [f.name, f.id, f.label, f.placeholder].join(' ');
  if (CRED_NAME.test(hay)) return true;
  if (formHasPassword) {
    if (type === 'email' || LOGIN_ID_NAME.test(hay)) return true;
    if (f.autocomplete.toLowerCase().includes('username')) return true;
  }
  return false;
}

export interface FieldSummary {
  tag: string;
  type: string;
  name: string;
  id: string;
  label: string;
  placeholder: string;
  required: boolean;
  selector: string;
  sensitive: boolean;
  neverFill: boolean;
}
export interface FormSummary {
  selector: string;
  action: string;
  method: string;
  kind: 'login' | 'search' | 'form';
  hasSensitiveFields: boolean;
  fields: FieldSummary[];
  submit: string;
}

/** Adds credential flags to each field and a form kind. Values are never read. */
export function classifyForm(form: RawForm): FormSummary {
  const hasPw = form.fields.some((f) => f.type.toLowerCase() === 'password');
  const fields: FieldSummary[] = form.fields.slice(0, MAX_ITEMS).map((f) => {
    const cred = isCredentialField(f, hasPw);
    return {
      tag: f.tag,
      type: f.type,
      name: clip(f.name),
      id: clip(f.id),
      label: clip(f.label),
      placeholder: cred ? '' : clip(f.placeholder),
      required: f.required,
      selector: f.selector,
      sensitive: cred,
      neverFill: cred
    };
  });
  const search = form.role === 'search' || form.fields.some((f) => f.type.toLowerCase() === 'search');
  return {
    selector: form.selector,
    action: form.action,
    method: form.method.toLowerCase(),
    kind: hasPw ? 'login' : search ? 'search' : 'form',
    hasSensitiveFields: fields.some((f) => f.sensitive),
    fields,
    submit: clip(form.submit)
  };
}

export interface PageSummary {
  url: string;
  title: string;
  headings: string[];
  navLinks: Array<{ text: string; url: string; sameOrigin: boolean; selector: string }>;
  forms: FormSummary[];
  buttons: Array<{ text: string; selector: string; kind: string }>;
  counts: RawPage['counts'];
  index?: number;
}

export function summarizePage(raw: RawPage, pageUrl: string, redact: (s: string) => string): PageSummary {
  const seen = new Set<string>();
  const navLinks: PageSummary['navLinks'] = [];
  for (const link of raw.navLinks) {
    const url = normalizeLink(pageUrl, link.href);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    navLinks.push({ text: redact(clip(link.text)), url, sameOrigin: sameOrigin(pageUrl, url), selector: link.selector });
  }
  return {
    url: pageUrl,
    title: redact(clip(raw.title, 200)),
    headings: raw.headings.map((h) => redact(clip(h))).slice(0, MAX_ITEMS),
    navLinks: navLinks.slice(0, MAX_ITEMS),
    forms: raw.forms.slice(0, MAX_ITEMS).map(classifyForm),
    buttons: raw.buttons.filter((b) => clip(b.text)).map((b) => ({ text: redact(clip(b.text)), selector: b.selector, kind: b.kind })).slice(0, MAX_ITEMS),
    counts: raw.counts
  };
}

export interface ExploreSummary {
  startUrl: string;
  origin: string;
  exploredAt: string;
  maxPages: number;
  pages: PageSummary[];
  skipped: Array<{ url: string; reason: string }>;
  siteNav: PageSummary['navLinks'];
  loginRequired: boolean;
  sensitiveFields: Array<{ page: string; form: string; field: string }>;
  policy: { filledFields: number; clicked: number; note: string };
}

export function buildSummary(startUrl: string, pages: PageSummary[], skipped: Array<{ url: string; reason: string }>, maxPages: number, at: string): ExploreSummary {
  const nav: PageSummary['navLinks'] = [];
  const seen = new Set<string>();
  for (const p of pages) {
    for (const l of p.navLinks) {
      if (!seen.has(l.url)) {
        seen.add(l.url);
        nav.push(l);
      }
    }
  }
  return {
    startUrl,
    origin: originOf(startUrl),
    exploredAt: at,
    maxPages,
    pages,
    skipped,
    siteNav: nav.slice(0, MAX_ITEMS * 2),
    loginRequired: pages.some((p) => p.forms.some((f) => f.kind === 'login')),
    sensitiveFields: pages.flatMap((p) => p.forms.flatMap((f) => f.fields.filter((x) => x.sensitive).map((x) => ({ page: p.url, form: f.selector, field: x.selector })))),
    policy: { filledFields: 0, clicked: 0, note: 'read-only explore: no typing, clicking or submitting' }
  };
}

/** Reads at most max bytes of a response body and cancels the rest of the download. */
export async function readCapped(res: { body: ReadableStream<Uint8Array> | null; arrayBuffer(): Promise<ArrayBuffer> }, max: number): Promise<string> {
  if (!res.body) return Buffer.from(await res.arrayBuffer()).subarray(0, max).toString('utf8');
  const reader = res.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  while (total < max) {
    const { done, value } = await reader.read();
    if (done) break;
    const buf = Buffer.from(value);
    chunks.push(buf.length > max - total ? buf.subarray(0, max - total) : buf);
    total += buf.length;
  }
  await reader.cancel().catch(() => undefined);
  return Buffer.concat(chunks).subarray(0, max).toString('utf8');
}

/** The real fetcher: global fetch, redirects checked one hop at a time, body capped. */
export const defaultFetcher: Fetcher = async (url: string, opts: FetchOptions): Promise<FetchResult> => {
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!opts.allow(current)) throw new Error(`blocked: ${current} needs the user's confirmation`);
    const timeout = AbortSignal.timeout(FETCH_TIMEOUT_MS);
    const res = await fetch(current, {
      redirect: 'manual',
      signal: AbortSignal.any([opts.signal, timeout]),
      headers: { accept: 'text/html,application/xhtml+xml', 'user-agent': 'DirectorsCut-Explorer/1' }
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      current = new URL(res.headers.get('location') as string, current).toString();
      continue;
    }
    const contentType = res.headers.get('content-type') ?? '';
    return { status: res.status, finalUrl: current, contentType, body: await readCapped(res, MAX_BODY_BYTES) };
  }
  throw new Error('too many redirects');
};

export interface ExploreDeps {
  fetcher: Fetcher;
  /** True when the host may be opened (own, local, or allowed by the user). */
  allowed(url: string): boolean;
  redact(s: string): string;
  now(): string;
}

export async function explore(startUrl: string, maxPages: number, deps: ExploreDeps, signal: AbortSignal): Promise<ExploreSummary> {
  const queue: string[] = [startUrl];
  const visited = new Set<string>();
  const pages: PageSummary[] = [];
  const skipped: Array<{ url: string; reason: string }> = [];
  while (queue.length > 0 && pages.length < maxPages) {
    if (signal.aborted) throw new ToolError('cancelled');
    const target = queue.shift() as string;
    if (visited.has(target)) continue;
    visited.add(target);
    let res: FetchResult;
    try {
      res = await deps.fetcher(target, { signal, allow: deps.allowed });
    } catch (err) {
      skipped.push({ url: target, reason: deps.redact(clip((err as Error).message, 200)) });
      continue;
    }
    if (!deps.allowed(res.finalUrl)) {
      skipped.push({ url: res.finalUrl, reason: 'safety gate: confirmation required' });
      continue;
    }
    if (res.status >= 400) {
      skipped.push({ url: target, reason: `HTTP ${res.status}` });
      continue;
    }
    if (res.contentType && !/html|xml/i.test(res.contentType)) {
      skipped.push({ url: target, reason: `not a web page (${clip(res.contentType, 40)})` });
      continue;
    }
    const summary = summarizePage(readHtml(res.body), res.finalUrl, deps.redact);
    summary.index = pages.length + 1;
    pages.push(summary);
    for (const link of summary.navLinks) {
      if (!visited.has(link.url) && isFollowable(startUrl, link.url)) queue.push(link.url);
    }
  }
  return buildSummary(startUrl, pages, skipped, maxPages, deps.now());
}

/** Own hosts come only from trusted places: the job's run settings and the host's config. Never from a tool argument. */
function ownHostsOf(env: Pick<ToolEnv, 'ownHosts'>, runUrl?: string): string[] {
  const hosts = [...(env.ownHosts ?? [])];
  if (runUrl) hosts.push(runUrl);
  return hosts;
}

/** Port of a URL with the scheme default filled in. */
function portOf(url: string): string {
  try {
    const u = new URL(url);
    return u.port || (u.protocol === 'https:' ? '443' : '80');
  } catch {
    return '';
  }
}

export function exploreUrlTool(env: ToolEnv, now: () => string = () => new Date().toISOString()): ToolDef {
  return {
    name: 'explore_url',
    untrusted: true,
    description:
      'Reads a web app read-only: page titles, headings, nav links, forms (fields only, credential fields flagged) and buttons, following same-origin nav links. Only http and https. A third-party URL needs the user to allow it first.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', minLength: 1 },
        maxPages: { type: 'integer', minimum: 1, maximum: 10 }
      },
      required: ['url'],
      additionalProperties: false
    },
    roles: ['director'],
    async handler(input, ctx) {
      const url = String(input.url).trim();
      const state = await env.store.get(ctx.jobId);
      const own = ownHostsOf(env, state.brief.run?.url);
      const runPort = state.brief.run?.url ? portOf(state.brief.run.url) : '';
      const cls = classifyUrl(url, own);
      if (cls.kind === 'unsupported') throw new ToolError(`url: only http and https URLs can be explored, not ${url.split(':')[0]}:`);
      if (cls.kind === 'invalid') throw new ToolError(`url: ${url} is not a valid URL`);
      const allowedHosts = new Set(state.thirdPartyOk);
      const allowed = (u: string): boolean => {
        const c = classifyUrl(u, own);
        if (c.kind === 'unsupported' || c.kind === 'invalid') return false;
        // A loopback address on a port other than the app's own is another local service: ask first.
        if (c.kind === 'local' && runPort && portOf(u) !== runPort) return allowedHosts.has(c.host);
        return !c.needsConfirmation || allowedHosts.has(c.host);
      };
      if (!allowed(url)) {
        env.emit({ jobId: ctx.jobId, kind: 'needUrlConfirm', url, message: `Allow ${cls.host}?` });
        throw new ToolError(`confirmation required: ${cls.host} is a third-party address. The user has been asked to allow it. Stop and say that you are waiting for the user. Do not try another way to open it.`);
      }
      const maxPages = typeof input.maxPages === 'number' ? input.maxPages : DEFAULT_MAX_PAGES;
      const summary = await explore(url, maxPages, { fetcher: env.fetcher, allowed, redact: (s) => env.redactor.redact(s), now }, ctx.signal);
      const redacted = env.redactor.redactDeep(summary);
      await writeJsonAtomic(path.join(env.store.jobDir(ctx.jobId), 'explore', 'dom_summary.json'), redacted);
      return JSON.stringify(redacted, null, 2);
    }
  };
}

export function requestConfirmationTool(env: ToolEnv): ToolDef {
  return {
    name: 'request_confirmation',
    description:
      'Asks the user to allow a third-party URL. It only shows the request. Nothing is allowed until the user clicks Allow in the panel; the tool never allows anything itself.',
    inputSchema: {
      type: 'object',
      properties: { url: { type: 'string', minLength: 1 }, reason: { type: 'string', maxLength: 300 } },
      required: ['url'],
      additionalProperties: false
    },
    roles: ['director', 'capture'],
    async handler(input, ctx) {
      const url = String(input.url).trim();
      const cls = classifyUrl(url);
      if (cls.kind === 'unsupported' || cls.kind === 'invalid') throw new ToolError(`url: ${url} cannot be opened (only http and https)`);
      const host = hostOf(url);
      env.emit({ jobId: ctx.jobId, kind: 'needUrlConfirm', url, message: `Allow ${host}?${typeof input.reason === 'string' && input.reason ? ` ${input.reason}` : ''}` });
      return `The user was asked to allow ${host}. Stop now and wait. You cannot allow it yourself.`;
    }
  };
}
