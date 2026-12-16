import { createHash } from 'node:crypto';

/** Canonical JSON: lexicographically sorted object keys, array order preserved. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') return `{${Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  return JSON.stringify(value);
}

/** Exact source-content comparison, independent of export metadata and row order. */
export function sourceDataSha256(snapshot: Record<string, unknown>): string {
  const data = Object.fromEntries(Object.entries(snapshot).filter(([name, rows]) => name !== 'manifest' && Array.isArray(rows)).map(([name, rows]) => [name, [...rows as { id: string }[]].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)]));
  return createHash('sha256').update(canonicalJson(data)).digest('hex');
}
