import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { load, readProof, readRun, redact, save } from '../src/storage.ts';
import type { Review } from '../src/types.ts';

function temp(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'orchestra-review-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('reads named inputs only, including optional CRLF event streams', t => {
  const dir = temp(t);
  writeFileSync(join(dir, 'state.json'), '{"id":"example"}');
  writeFileSync(join(dir, 'unrelated.json'), 'invalid');
  assert.deepEqual(readRun(dir), { state: { id: 'example' }, events: [] });
  writeFileSync(join(dir, 'events.jsonl'), '\r\n{"n":1}\r\n{"n":2}');
  assert.deepEqual(readRun(dir).events, [{ n: 1 }, { n: 2 }]);
  assert.deepEqual(readProof(join(dir, 'state.json')), { id: 'example' });
  writeFileSync(join(dir, 'events.jsonl'), '{}\nconfidential-data');
  assert.throws(() => readRun(dir), { message: 'Invalid JSON in events.jsonl line 2' });
});

test('rejects oversized or malformed input', t => {
  const file = join(temp(t), 'proof.json');
  writeFileSync(file, Buffer.from([255]));
  assert.throws(() => readProof(file));
  truncateSync(file, 16 * 1024 * 1024 + 1);
  assert.throws(() => readProof(file), /oversized/);
});

test('rejects symlinks for files and databases', { skip: process.platform === 'win32' }, t => {
  const dir = temp(t);
  const other = join(dir, 'other');
  const file = join(dir, 'state.json');
  writeFileSync(other, '{}');
  symlinkSync(other, file);
  assert.throws(() => readRun(dir), /regular/);
  assert.throws(() => save(file, {} as Review), /regular/);
  assert.equal(readFileSync(other, 'utf8'), '{}');
});

test('redacts common credentials without rewriting original values or ordinary prose', () => {
  const input = {
    apiKey: 'hidden',
    summary: 'Secret scan passed. Token rotation required.',
    nested: [
      'Authorization: Bearer hidden',
      'DATABASE_URL=postgres://user:hidden@localhost/db',
      'OPENAI_API_KEY="hidden value"',
      '--token hidden', 'password=hidden', '?access_token=hidden&ok=true',
      '-----BEGIN RSA PRIVATE KEY-----\nhidden\n-----END RSA PRIVATE KEY-----',
      'ghp_hidden111111111111', 'eyJheader.hidden.sign',
    ],
  };
  const clean = redact(input);
  assert.equal(input.apiKey, 'hidden');
  assert.equal(clean.summary, input.summary);
  assert.doesNotMatch(JSON.stringify(clean), /hidden/);
  assert.deepEqual(clean, redact(clean));
});

test('persists only sanitized data, deduplicates and detects corruption', t => {
  const path = join(temp(t), 'nested', 'history.sqlite');
  const report: Review = {
    version: 1, id: 'wf-1', title: 'test', profile: 'standard', snapshot: 'abc',
    verdict: 'review', requirements: [], tasks: [], checks: [], events: [],
    decisions: ['token=confidential'], issues: [],
  };
  const hash = save(path, report);
  assert.match(hash, /^[a-f0-9]{64}$/);
  assert.equal(hash, save(path, report));
  assert.deepEqual(load(path, hash), redact(report));
  assert.throws(() => load(path, 'xyz'), /Invalid review hash/);
  assert.throws(() => load(path, '0'.repeat(64)), /not found/);
  assert.equal(readFileSync(path).includes('confidential'), false);
  const db = new DatabaseSync(path);
  db.prepare('UPDATE reviews SET payload = ?').run('{}');
  db.close();
  assert.throws(() => load(path, hash), /integrity/);
  assert.throws(() => save(path, report), /integrity/);
});
