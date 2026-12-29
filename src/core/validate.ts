import { createHash } from 'node:crypto';
import type { Transition } from './types';

const FIELDS = ['role', 'origin', 'destination', 'relation', 'label', 'provenance', 'evidence', 'cause'] as const;
const RELATIONS = ['ボタンクリック', '正常系入力', 'ホバー'];

const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

function isPaths(v: unknown): boolean {
  return Array.isArray(v) && v.every((p) => isStrings(p) && p.length > 0 && p.every((label) => label !== ''));
}

function itemError(item: unknown): string | null {
  if (typeof item !== 'object' || item === null || Array.isArray(item)) return 'is not an object';
  const t = item as Record<string, unknown>;
  for (const field of FIELDS) {
    if (!(field in t)) return `${field} is missing`;
    if (field !== 'evidence' && typeof t[field] !== 'string') return `${field} must be a string`;
  }
  if (!isStrings(t.evidence)) return 'evidence must be an array of strings';
  for (const field of ['origin', 'destination']) {
    if (!(t[field] as string).startsWith('/')) return `${field} does not start with /`;
  }
  if (t.origin === t.destination) return 'origin and destination are the same';
  if (!RELATIONS.includes(t.relation as string)) return `relation must be one of ${RELATIONS.join(', ')}`;
  if ('paths' in t && !isPaths(t.paths)) return 'paths must be an array of non-empty arrays of non-empty strings';
  return null;
}

export function parseDiagram(text: string): { ok: true; transitions: Transition[] } | { ok: false; error: string } {
  const fail = (error: string) => ({ ok: false as const, error });
  const body = text.replace(/^\uFEFF/, '');
  if (!body.trim()) return fail('the file is empty');
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    return fail('not valid JSON');
  }
  if (!Array.isArray(data)) return fail('top level is not an array');
  if (data.length === 0) return fail('the array is empty');
  for (const [i, item] of data.entries()) {
    const error = itemError(item);
    if (error) return fail(`item ${i}: ${error}`);
  }
  return { ok: true, transitions: data.map((t) => ({ ...t, paths: t.paths ?? [] })) };
}

function sortKeys(_key: string, value: unknown): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return value;
  const object = value as Record<string, unknown>;
  return Object.fromEntries(Object.keys(object).sort().map((k) => [k, object[k]]));
}

/** Identifies a diagram by its content, whatever the file is called. */
export function fingerprint(transitions: Transition[]): string {
  return createHash('sha256').update(JSON.stringify(transitions, sortKeys)).digest('hex');
}
