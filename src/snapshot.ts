import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readdir, lstat } from 'node:fs/promises'
import { join } from 'node:path'
import type { Review } from './types.ts'

// Match Orchestra project_snapshot's Python code point order, including non-BMP names.
const skip = new Set(['.git','.orchestra','node_modules','__pycache__','.venv'])
export async function snapshot(root:string) {
  const h = createHash('sha256')
  async function walk(dir:string) {
    const names = (await readdir(join(root,dir))).sort((a,b)=>Buffer.compare(Buffer.from(a),Buffer.from(b)))
    const dirs:string[] = []
    for (const name of names) {
      const rel = join(dir,name), path = join(root,rel)
      const stat = await lstat(path)
      if(stat.isDirectory()){ if(!skip.has(name)) dirs.push(rel); continue }
      if(stat.isSymbolicLink()) throw Error('Live comparison requires a symlink-free project')
      if(!stat.isFile()) throw Error('Unsupported project file type')
      const digest = createHash('sha256')
      for await (const chunk of createReadStream(path)) digest.update(chunk)
      h.update(JSON.stringify([rel,'file',digest.digest('hex')])+'\n')
    }
    for(const d of dirs) await walk(d)
  }
  if(!(await lstat(root)).isDirectory()) throw Error('Expected project directory')
  await walk('')
  return h.digest('hex')
}

export async function compare(r:Review,root:string) {
  const equal = r.snapshot === await snapshot(root)
  const detail = equal ? 'Matches the validated project at import time.' : 'Current project differs or no validated snapshot exists.'
  r.checks.push({name:'Local workspace',status:equal?'verified':'stale',detail})
  if(!equal) {
    r.issues.unshift(detail)
    for(const q of r.requirements) if(q.status==='verified'){q.status='stale';q.reason=detail}
  }
}
