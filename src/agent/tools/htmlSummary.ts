// A small, tolerant HTML reader for explore_url. It reads the page the server sent (no scripts run),
// and lists what the director needs: title, headings, nav links, forms (fields only, never values)
// and buttons. Not a full parser: it handles real-world markup well enough for a summary.

export interface RawField {
  tag: string;
  type: string;
  name: string;
  id: string;
  label: string;
  placeholder: string;
  autocomplete: string;
  required: boolean;
  selector: string;
}
export interface RawForm {
  selector: string;
  action: string;
  method: string;
  role: string;
  fields: RawField[];
  submit: string;
}
export interface RawPage {
  title: string;
  headings: string[];
  navLinks: Array<{ text: string; href: string; selector: string }>;
  forms: RawForm[];
  buttons: Array<{ text: string; selector: string; kind: string }>;
  counts: { links: number; forms: number; buttons: number; images: number };
}

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const NAV_TAGS = new Set(['nav', 'header', 'aside']);
const MAX_ITEMS = 50;

function decode(s: string): string {
  return s
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/gi, '&');
}

function attrs(src: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  for (const m of src.matchAll(re)) {
    const k = (m[1] ?? '').toLowerCase();
    if (k) out[k] = decode(m[2] ?? m[3] ?? m[4] ?? '');
  }
  return out;
}

function selectorOf(tag: string, a: Record<string, string>): string {
  if (a.id) return `#${a.id}`;
  const tid = a['data-testid'] ?? a['data-test'];
  if (tid) return `[data-testid="${tid}"]`;
  if (a.name) return `${tag}[name="${a.name}"]`;
  return tag;
}

const clean = (s: string): string => decode(s).replace(/\s+/g, ' ').trim();

export function readHtml(html: string): RawPage {
  const src = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style\s*>/gi, ' ');
  const page: RawPage = { title: '', headings: [], navLinks: [], forms: [], buttons: [], counts: { links: 0, forms: 0, buttons: 0, images: 0 } };
  const allAnchors: RawPage['navLinks'] = [];
  const labels = new Map<string, string>();
  const stack: Array<{ tag: string; nav: boolean }> = [];
  let navDepth = 0;
  let form: RawForm | undefined;
  type Capture = { kind: 'title' | 'heading' | 'anchor' | 'button' | 'label'; tag: string; text: string; data?: Record<string, string>; inNav?: boolean; formRef?: RawForm; role?: string };
  let cap: Capture | undefined;
  const pendingLabelFields: Array<{ field: RawField; id: string }> = [];

  const re = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>|([^<]+)/g;
  for (const m of src.matchAll(re)) {
    if (m[4] !== undefined) {
      if (cap) cap.text += ` ${m[4]}`;
      continue;
    }
    const closing = m[1] === '/';
    const tag = (m[2] ?? '').toLowerCase();
    const a = closing ? {} : attrs(m[3] ?? '');
    if (closing) {
      if (cap && cap.tag === tag) {
        const text = clean(cap.text);
        const d = cap.data ?? {};
        if (cap.kind === 'title') page.title = text;
        else if (cap.kind === 'heading') {
          if (text) page.headings.push(text);
        } else if (cap.kind === 'anchor') {
          const link = { text, href: d.href ?? '', selector: d.selector ?? 'a' };
          allAnchors.push(link);
          if (cap.inNav) page.navLinks.push(link);
          if (d.cta === '1' && text) page.buttons.push({ text, selector: link.selector, kind: 'link-button' });
        } else if (cap.kind === 'button') {
          if (text) page.buttons.push({ text, selector: d.selector ?? 'button', kind: 'button' });
          if (cap.formRef && !cap.formRef.submit && (d.type === 'submit' || d.type === '')) cap.formRef.submit = text;
        } else if (cap.kind === 'label' && d.for) {
          labels.set(d.for, text);
        }
        cap = undefined;
      }
      if (tag === 'form') form = undefined;
      const idx = stack.map((s) => s.tag).lastIndexOf(tag);
      if (idx >= 0) {
        for (const closed of stack.splice(idx)) if (closed.nav) navDepth = Math.max(0, navDepth - 1);
      }
      continue;
    }
    if (!VOID.has(tag) && !(m[3] ?? '').trimEnd().endsWith('/')) {
      const nav = NAV_TAGS.has(tag) || a.role === 'navigation' || a.role === 'menubar';
      stack.push({ tag, nav });
      if (nav) navDepth += 1;
    }
    switch (tag) {
      case 'title':
        cap = { kind: 'title', tag, text: '' };
        break;
      case 'h1':
      case 'h2':
      case 'h3':
        cap = { kind: 'heading', tag, text: '' };
        break;
      case 'a':
        page.counts.links += 1;
        if (a.href !== undefined) {
          const cls = a.class ?? '';
          cap = {
            kind: 'anchor',
            tag,
            text: a['aria-label'] ?? '',
            inNav: navDepth > 0,
            data: { href: a.href, selector: selectorOf('a', a), cta: /\b(btn|button)\b|cta/i.test(cls) ? '1' : '0' }
          };
        }
        break;
      case 'img':
        page.counts.images += 1;
        break;
      case 'label':
        cap = { kind: 'label', tag, text: '', data: { for: a.for ?? '' } };
        break;
      case 'form':
        page.counts.forms += 1;
        form = { selector: selectorOf('form', a), action: a.action ?? '', method: a.method ?? 'get', role: a.role ?? '', fields: [], submit: '' };
        page.forms.push(form);
        break;
      case 'button': {
        page.counts.buttons += 1;
        cap = { kind: 'button', tag, text: a['aria-label'] ?? '', data: { selector: selectorOf('button', a), type: (a.type ?? '').toLowerCase() }, ...(form ? { formRef: form } : {}) };
        break;
      }
      case 'input':
      case 'select':
      case 'textarea': {
        const type = (a.type ?? (tag === 'input' ? 'text' : tag)).toLowerCase();
        if (tag === 'input' && (type === 'submit' || type === 'button')) {
          page.counts.buttons += 1;
          const text = clean(a.value ?? '');
          if (text) page.buttons.push({ text, selector: selectorOf('input', a), kind: 'button' });
          if (form && type === 'submit' && !form.submit) form.submit = text;
          break;
        }
        if (tag === 'input' && (type === 'hidden' || type === 'reset')) break;
        const field: RawField = {
          tag,
          type,
          name: a.name ?? '',
          id: a.id ?? '',
          label: a['aria-label'] ?? '',
          placeholder: a.placeholder ?? '',
          autocomplete: a.autocomplete ?? '',
          required: a.required !== undefined,
          selector: selectorOf(tag, a)
        };
        if (a.id) pendingLabelFields.push({ field, id: a.id });
        if (form) form.fields.push(field);
        else {
          let loose = page.forms.find((f) => f.role === 'loose');
          if (!loose) {
            loose = { selector: 'body', action: '', method: 'get', role: 'loose', fields: [], submit: '' };
            page.forms.push(loose);
          }
          loose.fields.push(field);
        }
        break;
      }
      default:
        if (a.role === 'button' && !cap) {
          page.counts.buttons += 1;
          cap = { kind: 'button', tag, text: a['aria-label'] ?? '', data: { selector: selectorOf(tag, a), type: '' } };
        }
    }
  }
  for (const { field, id } of pendingLabelFields) {
    const l = labels.get(id);
    if (l && !field.label) field.label = l;
  }
  if (page.navLinks.length === 0) page.navLinks = allAnchors;
  page.navLinks = page.navLinks.slice(0, MAX_ITEMS);
  page.headings = page.headings.slice(0, MAX_ITEMS);
  page.buttons = page.buttons.slice(0, MAX_ITEMS);
  return page;
}
