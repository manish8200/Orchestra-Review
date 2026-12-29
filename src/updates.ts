import { randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { packageVersion } from './setup.ts'
import { readText } from './storage.ts'

const packages = ['@manish8200/orchestra-review', '@manish8200/aisoc'] as const
const ttl = 24 * 60 * 60 * 1000
const limit = 32 * 1024
type Tags = { latest?: string, alpha?: string }
type Cache = { at: number, results: (Tags | null)[] }

function version(s: unknown): s is string {
  if (typeof s !== 'string' || s.length > 128) return false
  const match = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-([\w-]+(?:\.[\w-]+)*))?(?:\+[\w-]+(?:\.[\w-]+)*)?$/.exec(s)
  return !!match && !s.includes('_') && !match[1]?.split('.').some(x => /^0\d+$/.test(x))
}

// Compare valid SemVer identifiers without rounding large integers.
export function compareVersions(a: string, b: string): number {
  if (!version(a) || !version(b)) throw Error('Invalid semantic version')
  const parts = (s: string) => s.split('+')[0].replace('-', '.').split('.')
  const left = parts(a), right = parts(b)
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const x = left[i], y = right[i]
    if (x === y) continue
    if (x === undefined) return i === 3 ? 1 : -1
    if (y === undefined) return i === 3 ? -1 : 1
    const nx = /^\d+$/.test(x), ny = /^\d+$/.test(y)
    if (nx !== ny) return nx ? -1 : 1
    if (nx && x.length !== y.length) return x.length > y.length ? 1 : -1
    return x > y ? 1 : -1
  }
  return 0
}

function home() {
  const dir = process.env.ORCHESTRA_REVIEW_HOME || join(homedir(), '.orchestra-review')
  if (!isAbsolute(dir)) throw Error('ORCHESTRA_REVIEW_HOME must be an absolute path')
  return dir
}
function read(name: string) {
  try {
    if (!lstatSync(home()).isDirectory()) return
    return JSON.parse(readText(join(home(), name), limit))
  } catch { return undefined }
}
function write(name: string, value: unknown) {
  const dir = home()
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (!lstatSync(dir).isDirectory()) throw Error('Invalid update settings directory')
  const tmp = join(dir, randomUUID() + '.tmp')
  writeFileSync(tmp, JSON.stringify(value), { flag: 'wx', mode: 0o600 })
  try { renameSync(tmp, join(dir, name)) }
  finally { rmSync(tmp, { force: true }) }
}
const enabled = () => read('updates.json')?.enabled === true

function tags(value: any): Tags | null {
  const latest = version(value?.latest) ? value.latest : undefined
  const alpha = version(value?.alpha) ? value.alpha : undefined
  return latest || alpha ? { latest, alpha } : null
}

async function query(name: typeof packages[number]): Promise<Tags | null> {
  try {
    const response = await fetch('https://registry.npmjs.org/-/package/' + name.replace('/', '%2f') + '/dist-tags', {
      redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(3500)
    })
    if (!response.ok || !response.body) {
      await response.body?.cancel()
      return null
    }
    let length = 0
    const chunks: Uint8Array[] = []
    for await (const chunk of response.body) {
      length += chunk.byteLength
      if (length > limit) return null
      chunks.push(chunk)
    }
    return tags(JSON.parse(Buffer.concat(chunks).toString()))
  } catch { return null }
}

function aisoc(): string | undefined {
  for (const path of [join(process.cwd(), 'node_modules', packages[1], 'package.json'),
    fileURLToPath(new URL('../../aisoc/package.json', import.meta.url))]) {
    try {
      const manifest = JSON.parse(readText(path, 256 * 1024))
      if (manifest.name === packages[1] && version(manifest.version)) return manifest.version
    } catch { /* optional package */ }
  }
}

function cached(): Cache | undefined {
  const data = read('updates-cache.json')
  if (Number.isSafeInteger(data?.at) && data.at > 0 && data.at <= Date.now() &&
      Array.isArray(data.results) && data.results.length === packages.length) {
    return { at: data.at, results: data.results.map(tags) }
  }
}

async function refresh(): Promise<Cache> {
  const results = await Promise.all(packages.map(query))
  const cache = { at: Date.now(), results }
  write('updates-cache.json', cache)
  return cache
}

function show(cache: Cache, onlyUpdates: boolean) {
  const current = [packageVersion(), aisoc()]
  packages.forEach((name, i) => {
    const local = current[i], info = cache.results[i]
    const candidates = [info?.latest, local?.split('+')[0].includes('-') ? info?.alpha : undefined]
      .filter(version).sort(compareVersions)
    const newest = candidates.at(-1)
    const upgrade = !!(local && newest && compareVersions(newest, local) > 0)
    if (onlyUpdates && !upgrade) return
    const message = !newest ? 'registry version unavailable' :
      !local ? 'latest ' + newest + ' (local version unknown)' :
      upgrade ? 'update available ' + local + ' → ' + newest : local + ' (no newer version found)'
    const line = name + ' — ' + message
    if (onlyUpdates) console.error(line)
    else console.log(line)
  })
}

export async function updates(args: string[]): Promise<void> {
  if (args.length !== 1 || !['check', 'enable', 'disable', 'status'].includes(args[0])) {
    throw Error('Usage: orchestra-review updates check|enable|disable|status')
  }
  const action = args[0]
  if (action === 'check') {
    show(await refresh(), false)
    return
  }
  if (action !== 'status') write('updates.json', { enabled: action === 'enable' })
  console.log('Dashboard update checks ' + (enabled() ? 'enabled (registry.npmjs.org, daily)' : 'disabled'))
  if (action === 'status') {
    const cache = cached()
    if (cache) {
      console.log('Last check ' + new Date(cache.at).toISOString())
      show(cache, false)
    }
  }
}

export async function notify(): Promise<void> {
  try {
    if (!process.stderr.isTTY || process.env.CI || !enabled()) return
    const cache = cached()
    const current = cache && Date.now() - cache.at < ttl ? cache : await refresh()
    if (enabled()) show(current, true)
  } catch { /* update checks never interrupt review */ }
}
