/** Lowercase ASCII slug, at most `max` chars. Falls back to "video". */
export function slugify(title: string, max = 40): string {
  const slug = title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/g, '');
  return slug || 'video';
}

/** A job id that is not in `existing`: slug, then slug-2, slug-3, ... */
export function uniqueJobId(title: string, existing: Iterable<string>): string {
  const taken = new Set(existing);
  const base = slugify(title);
  if (!taken.has(base)) return base;
  for (let n = 2; n < 10000; n++) {
    const suffix = `-${n}`;
    const candidate = base.slice(0, 64 - suffix.length) + suffix;
    if (!taken.has(candidate)) return candidate;
  }
  throw new Error('could not allocate a job id');
}

/** Next scene id of the form s1, s2, ... not present in `existing`. */
export function nextSceneId(existing: Iterable<string>): string {
  const taken = new Set(existing);
  for (let n = 1; n < 100000; n++) {
    const id = `s${n}`;
    if (!taken.has(id)) return id;
  }
  throw new Error('could not allocate a scene id');
}
