import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { compareVersions, updates, notify } from '../src/updates.ts'

function environment(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'orchestra-review-updates-'))
  const orig = process.env.ORCHESTRA_REVIEW_HOME, ci = process.env.CI
  const tty = Object.getOwnPropertyDescriptor(process.stderr, 'isTTY')
  const notices: string[] = [], output: string[] = [], urls: string[] = []
  process.env.ORCHESTRA_REVIEW_HOME = dir
  delete process.env.CI
  Object.defineProperty(process.stderr, 'isTTY', { configurable: true, value: true })
  t.after(() => {
    if (tty) Object.defineProperty(process.stderr, 'isTTY', tty)
    else Reflect.deleteProperty(process.stderr, 'isTTY')
    if (orig === undefined) delete process.env.ORCHESTRA_REVIEW_HOME
    else process.env.ORCHESTRA_REVIEW_HOME = orig
    if (ci === undefined) delete process.env.CI
    else process.env.CI = ci
    rmSync(dir, { recursive: true, force: true })
  })
  t.mock.method(console, 'error', (s: string) => notices.push(s))
  t.mock.method(console, 'log', (s: string) => output.push(s))
  const mock = t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    if (options.redirect !== 'error' || options.credentials !== 'omit') throw Error()
    urls.push(url)
    return Response.json({ latest: '1234.0.0', alpha: '1234.0.1-alpha.2' })
  })
  return { dir, notices, output, urls, mock }
}

test('semantic precedence and prereleases', () => {
  const list = ['1.0.0-alpha', '1.0.0-alpha.2', '1.0.0-alpha.10', '1.0.0-alpha.beta',
    '1.0.0-beta', '1.0.0', '1.9.0', '1.10.0', '2.0.0-rc.1']
  assert.deepEqual([...list].reverse().sort(compareVersions), list)
  assert.equal(compareVersions('1.0.0+xyz', '1.0.0'), 0)
  for (const s of ['1.0.0-01', '1.0.3\n', 'v1.0.0', '1.0', '1.0.0-foo_bar']) {
    assert.throws(() => compareVersions(s, '1.0.0'))
  }
})

test('offline default, explicit one-time check, cached status', async t => {
  const { urls, output, dir } = environment(t)
  await notify()
  await updates(['status'])
  await assert.rejects(updates(['enable', 'ignored']))
  assert.equal(urls.length, 0)
  assert.equal(existsSync(join(dir, 'updates.json')), false)
  await updates(['check'])
  await updates(['status'])
  await notify()
  assert.deepEqual(urls, ['orchestra-review','aisoc'].map(n =>
    'https://registry.npmjs.org/-/package/@manish8200%2f' + n + '/dist-tags'))
  assert.match(output.join('\n'), /update available/)
  assert.match(output.join('\n'), /Last check/)
  assert.equal(existsSync(join(dir, 'updates.json')), false)
})

test('opt-in notifications use cache and respect CI, expiry and disable', async t => {
  const { urls, dir, notices } = environment(t)
  await updates(['enable'])
  process.env.CI = 'true'
  await notify()
  assert.equal(urls.length, 0)
  delete process.env.CI
  await notify()
  await notify()
  assert.equal(urls.length, 2)
  assert.match(notices.join(' '), /orchestra-review.*update available/)
  writeFileSync(join(dir, 'updates-cache.json'), JSON.stringify({ at: 1, results: [null, null] }))
  await notify()
  assert.equal(urls.length, 4)
  await updates(['disable'])
  rmSync(join(dir, 'updates-cache.json'))
  await notify()
  assert.equal(urls.length, 4)
})

test('malformed data and network failures produce no misleading notification', async t => {
  const { mock, notices, output } = environment(t)
  mock.mock.mockImplementationOnce(async () => Response.json({ latest: '9.0.0\x1b[31m' }))
  mock.mock.mockImplementationOnce(async () => { throw Error('offline') }, 1)
  await updates(['enable'])
  await notify()
  await updates(['status'])
  assert.equal(notices.length, 0)
  assert.equal(output.filter(s => s.includes('unavailable')).length, 2)
})
