import {blockers} from './decisions.ts'
import {database,load,redact} from './storage.ts'
import type {Review} from './types.ts'

export type Summary = {
  hash:string, workflow:string, time:string, verified:number, total:number,
  retries:number, failures:number, durationSeconds:number|null, flags:string[], decisions:string[]
  snapshot:string, blockers:number
}
export function summarize(r:Review,hash:string,time:string,decisions:string[]):Summary{
  const times=r.events.map(e=>Date.parse(e.time)).filter(Number.isFinite)
  return {hash,workflow:r.id,time,decisions,snapshot:r.snapshot,blockers:new Set(blockers(r)).size,
    verified:r.requirements.filter(q=>q.status==='verified').length,total:r.requirements.length,
    retries:r.tasks.reduce((n,t)=>n+Math.max(0,t.attempts-1),0),
    failures:r.tasks.filter(t=>t.status==='failed').length,
    durationSeconds:times.length>1?(times.reduce((a,b)=>Math.max(a,b))-times.reduce((a,b)=>Math.min(a,b)))/1000:null,
    flags:[...new Set([...r.checks.filter(c=>c.status==='failed').map(c=>c.name),
      ...r.findings?.filter(f=>f.severity!=='low').map(f=>f.title)??[]])]}
}

// A private DB per repository keeps cross-project history out of exports.
export function history(file:string):Summary[]{
  const db=database(file,true)
  try{
    const has=db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='decisions'").get()
    const rows=db.prepare('SELECT hash,created_at FROM reviews ORDER BY rowid DESC LIMIT 50').all()
    return rows.map(row=>{
      const hash=String(row.hash)
      const decisions=has?db.prepare('SELECT receipt FROM decisions WHERE hash=? ORDER BY id DESC LIMIT 20').all(hash)
        .map(d=>JSON.parse(String(d.receipt))).map(d=>String(d.at)+' · '+String(d.action)+' · '+String(d.note)):[]
      return summarize(load(file,hash),hash,String(row.created_at),redact(decisions))
    })
  }finally{db.close()}
}
