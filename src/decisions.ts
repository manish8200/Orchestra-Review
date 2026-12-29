import {createHash} from 'node:crypto'
import {createInterface} from 'node:readline/promises'
import {database,redact,save} from './storage.ts'
import {snapshot} from './snapshot.ts'
import type {Review} from './types.ts'

const mandatory=['acceptance','build','tests','review','approvals','scope','snapshot','security','workflow_safety','objections','Local workspace']
// Imported text must not be able to move the cursor or clear the terminal.
export const printable=(text:string)=>text.replace(/[\x00-\x1f\x7f-\x9f]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'))

export function blockers(r: Review) {
  const problems = [...r.issues]
  if (r.source!=='orchestra' || r.verdict!=='SUCCESS' || !r.snapshot) problems.push('A successful Orchestra run is required')
  if(!r.policyHash) problems.push('Supply a trusted policy')
  if(!r.requirements.length || r.requirements.some(q=>q.status!=='verified')) problems.push('Requirement evidence incomplete')
  if(!r.tasks.length || r.tasks.some(t=>t.status!=='done')) problems.push('Incomplete tasks')
  for(const name of mandatory) if(!r.checks.some(c=>c.name===name)) problems.push('Missing check '+name+(name==='workflow_safety'?' (needs a run from AI Orchestra 0.2.0 or later)':''))
  for(const c of r.checks) if(c.status!=='verified') problems.push(c.name+' '+c.status)
  for(const f of r.findings??[]) if(f.severity==='high'||f.id.startsWith('limit-')) problems.push(f.title)
  return problems
}

export function correction(r:Review,target:string) {
  const q=r.requirements.find(x=>x.id===target)
  const f=r.findings?.find(x=>x.id===target)
  if(!q&&!f) throw Error('Choose a requirement or finding ID')
  const ids=q?.tasks??f!.tasks
  const tasks=r.tasks.filter(t=>ids.includes(t.id))
  const paths=[...new Set(f?.paths??tasks.flatMap(t=>t.files))]
  const safe=paths.every(p=>p && !/^(?:[\\/]|[A-Za-z]:)|(?:^|[\\/])\.\.(?:[\\/]|$)|[\x00-\x1f]/.test(p))
  const attempts=tasks.map(t=>{
    const limit=['planner','architect','challenger','senior-reviewer'].includes(t.role)?5:3
    return {task:t.id,limit,retries:Math.max(0,t.attempts-1),stop:!t.attempts||!['done','failed'].includes(t.status)||t.attempts-1>=limit}
  })
  const stop=!safe||!paths.length||!tasks.length||ids.length!==tasks.length||attempts.some(x=>x.stop)
  return {target,objective:q?.text??f!.title,reason:q?.reason??f!.detail,
    disposition:stop?'escalate':'request-fix',attempts,suggestedPaths:safe?paths:[],
    affectedTasks:r.tasks.filter(t=>ids.includes(t.id)||t.files.some(p=>paths.includes(p))).map(t=>t.id),
    revalidate:['affected tests','integration suite','policy','independent review','fresh project snapshot'],
    executionAuthorized:false}
}

export function fingerprint(r:Review) {
  return createHash('sha256').update(JSON.stringify(redact(r))).digest('hex')
}

export async function recordDecision(r:Review,file:string,action:string,note:string,target?:string,root?:string) {
  if(!['approve','reject','fix','comment'].includes(action)||!note.trim()) throw Error('Choose approve, reject, fix or comment and provide --note')
  if(action==='approve'){
    const errors=blockers(r)
    if(!root||errors.length) throw Error('Approval blocked. '+errors.slice(0,8).map(printable).join(' | '))
  }
  const request=action==='fix'?correction(r,target??''):undefined
  if(!process.stdin.isTTY||!process.stderr.isTTY) throw Error('Decisions require an interactive terminal')
  const hash=fingerprint(r)
  const prompt=createInterface({input:process.stdin,output:process.stderr})
  try {
    const expected=action+' '+hash.slice(0,12)
    const summary=JSON.stringify(redact({workflow:r.id,snapshot:r.snapshot,note,request,checks:r.checks,requirements:r.requirements,findings:r.findings}))
    const answer=await prompt.question(printable(summary)+'\nConfirm local review only. Type '+expected+' to continue\n')
    if(answer!==expected) throw Error('Cancelled')
  } finally { prompt.close() }
  if(action==='approve' && await snapshot(root!)!==r.snapshot) throw Error('Workspace changed during review')
  if(save(file,r)!==hash) throw Error('Report changed')
  const receipt=redact({hash,snapshot:r.snapshot,workflow:r.id,action,note,request,at:new Date().toISOString()})
  const db=database(file,false)
  try {
    db.exec('CREATE TABLE IF NOT EXISTS decisions(id INTEGER PRIMARY KEY, hash TEXT NOT NULL, receipt TEXT NOT NULL) STRICT')
    db.prepare('INSERT INTO decisions(hash,receipt) VALUES(?,?)').run(hash,JSON.stringify(receipt))
  } finally {db.close()}
  return receipt
}
