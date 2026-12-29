import { createHash } from 'node:crypto';
import {
  closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Review } from './types.ts';

const MiB = 1024 * 1024;

// Read only named inputs. Never follow references to other artifacts from a run.
export function readText(file: string, max: number): string {
  if (!lstatSync(file).isFile()) throw new Error('Expected a regular input file');
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > max) throw new Error('Invalid or oversized input file');
    const bytes = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < stat.size) {
      const n = readSync(fd, bytes, offset, stat.size - offset, null);
      if (!n) throw new Error('Input changed while reading');
      offset += n;
    }
    const after = fstatSync(fd);
    if (after.size !== stat.size || after.mtimeMs !== stat.mtimeMs) {
      throw new Error('Input changed while reading');
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } finally {
    closeSync(fd);
  }
}

function parse(text: string, source: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // JSON.parse errors can echo sensitive input.
    throw new Error('Invalid JSON in ' + source);
  }
}

export function readRun(dir: string): { state: unknown; events: unknown[] } {
  if (!lstatSync(dir).isDirectory()) throw new Error('Expected a regular workflow directory');
  const state = parse(readText(join(dir, 'state.json'), 16 * MiB), 'state.json');
  const events: unknown[] = [];
  let log: string;
  try {
    log = readText(join(dir, 'events.jsonl'), 32 * MiB);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { state, events };
    throw error;
  }
  let lineNo = 0;
  for (const [raw] of log.matchAll(/[^\n]*\n|[^\n]+$/g)) {
    lineNo++;
    if (!raw.trim()) continue;
    if (events.length >= 100_000) throw new Error('Too many events in events.jsonl');
    events.push(parse(raw, 'events.jsonl line ' + lineNo));
  }
  return { state, events };
}

export function readPatch(file:string) {return readText(file, 4 * MiB)}

export function readProof(file: string): unknown {
  return parse(readText(file, 16 * MiB), 'proof file');
}

const mask = '[REDACTED]';
const secretName = String.raw`(?:password|passwd|pwd|secret|token|api[_-]?key|private[_-]?key|access[_-]?token|client[_-]?secret|credentials?)`;
const secretValue = String.raw`(?:"(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$)|[^\s&,;]+)`;
const assignment = new RegExp(String.raw`((?:\b|_)${secretName}["']?\s*[:=]\s*)${secretValue}`, 'gi');
const cliArgument = new RegExp(String.raw`(--${secretName}\s+)${secretValue}`, 'gi');
const sensitiveKey = /^(?:authorization|cookie|set-cookie|password|passwd|pwd|secret|token|(?:api|private)[_-]?key|(?:access|refresh|id|auth)[_-]?token|client[_-]?secret|credentials?)$/i;

// Defense in depth for normalized reports, not a guarantee of secret detection.
function scrub(text: string): string {
  return text
    .replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, mask)
    .replace(/\b(?:gh[pousr]_|github_pat_|npm_|sk-|xox[baprs]-)[\w-]{12,}|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, mask)
    .replace(/(\b[a-z][\w+.-]{0,24}:\/\/)[^\s/@]+@/gi, '$1' + mask + '@')
    .replace(/(\b(?:bearer|basic)\s+)[^\s"'&,;]+/gi, '$1' + mask)
    .replace(/(\b(?:authorization|cookie|set-cookie)\s*:\s*)[^\r\n]+/gi, '$1' + mask)
    .replace(assignment, '$1' + mask)
    .replace(cliArgument, '$1' + mask);
}

export function redact<T>(data: T): T {
  function visit(value: unknown, depth: number): unknown {
    if (depth > 64) throw new Error('Report exceeds nesting limit');
    if (typeof value === 'string') return scrub(value);
    if (Array.isArray(value)) return value.map(item => visit(item, depth + 1));
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([key, item]) =>
        [scrub(key), sensitiveKey.test(key) ? mask : visit(item, depth + 1)]));
    }
    return value;
  }
  return visit(data, 0) as T;
}

export function database(path: string, readOnly: boolean): DatabaseSync {
  const file = resolve(path);
  if (!readOnly) {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    try {
      closeSync(openSync(file, 'wx', 0o600));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
  if (!lstatSync(file).isFile()) throw new Error('Expected a regular database file');
  const db = new DatabaseSync(file, { readOnly, timeout: 3000 });
  db.exec('PRAGMA trusted_schema = OFF');
  return db;
}

function digest(payload: string): string {
  return createHash('sha256').update(payload).digest('hex');
}

export function save(dbPath: string, report: Review): string {
  const payload = JSON.stringify(redact(report));
  const hash = digest(payload);
  const db = database(dbPath, false);
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS reviews (
      hash TEXT PRIMARY KEY, payload TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) STRICT`);
    db.prepare('INSERT INTO reviews(hash, payload) VALUES (?, ?) ON CONFLICT(hash) DO NOTHING')
      .run(hash, payload);
    verifiedPayload(db, hash);
    return hash;
  } finally {
    db.close();
  }
}

function verifiedPayload(db: DatabaseSync, hash: string): string {
  const row = db.prepare('SELECT payload FROM reviews WHERE hash = ?').get(hash);
  if (!row) throw new Error('Review not found');
  if (typeof row.payload !== 'string' || digest(row.payload) !== hash) {
    throw new Error('Review integrity check failed');
  }
  return row.payload;
}

export function load(dbPath: string, hash: string): Review {
  if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error('Invalid review hash');
  const db = database(dbPath, true);
  try {
    return redact(parse(verifiedPayload(db, hash), 'stored review') as Review);
  } finally {
    db.close();
  }
}
