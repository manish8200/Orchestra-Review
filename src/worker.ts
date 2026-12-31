import {createHash,randomUUID} from 'node:crypto'
import {database} from './storage.ts'

export const exhausted='Worker retry budget exhausted. Inspect worker status and ask the owner before resuming.'
const busy='Worker busy. Another worker holds the lease, and a crashed worker frees up within 10 minutes.'
const ttl=600000

// A separate database keeps the worker lease independent of read-only review history.
export function worker(file:string){
  const db=database(file,false)
  db.exec("CREATE TABLE IF NOT EXISTS worker(id INTEGER PRIMARY KEY, failures INTEGER NOT NULL, lease TEXT, expiry INTEGER); INSERT OR IGNORE INTO worker VALUES(1,0,NULL,0); CREATE TABLE IF NOT EXISTS notices(id TEXT PRIMARY KEY, kind TEXT, at TEXT DEFAULT CURRENT_TIMESTAMP)")
  const token=randomUUID()
  const status=()=>db.prepare('SELECT failures,expiry FROM worker WHERE id=1').get()!
  return {
    status,
    acquire(now=Date.now()){
      // Its own lease is still held when finish() failed to write.
      if(!db.prepare('UPDATE worker SET lease=?,expiry=? WHERE id=1 AND failures<4 AND (lease IS NULL OR lease=? OR expiry<?)').run(token,now+ttl,token,now).changes)
        throw Error(Number(status().failures)>=4?exhausted:busy)
    },
    renew(now=Date.now()){
      if(!db.prepare('UPDATE worker SET expiry=? WHERE id=1 AND lease=?').run(now+ttl,token).changes)throw Error('Worker lease expired')
    },
    release(){db.prepare('UPDATE worker SET lease=NULL,expiry=0 WHERE id=1 AND lease=?').run(token)},
    finish(ok:boolean){
      const r=db.prepare('UPDATE worker SET failures=CASE WHEN ? THEN 0 ELSE failures+1 END,lease=NULL,expiry=0 WHERE id=1 AND lease=? RETURNING failures').get(Number(ok),token)
      if(!r)throw Error('Worker lease expired')
      return Number(r.failures)
    },
    resume(){
      db.exec('BEGIN IMMEDIATE')
      try{
        if(!db.prepare('UPDATE worker SET failures=0 WHERE id=1 AND failures>=4 AND lease IS NULL').run().changes)
          throw Error('No exhausted worker awaiting recovery')
        db.prepare("DELETE FROM notices WHERE kind='retries-exhausted'").run()
        db.exec('COMMIT')
      }catch(e){
        if(db.isTransaction)db.exec('ROLLBACK')
        throw e
      }
    },
    notice(kind:'blocked'|'review-ready'|'stale'|'retries-exhausted',key:string){
      const id=createHash('sha256').update(kind+key).digest('hex')
      return !!db.prepare('INSERT OR IGNORE INTO notices(id,kind) VALUES(?,?)').run(id,kind).changes
    },
    close(){db.close()}
  }
}
