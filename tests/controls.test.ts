import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync,spawnSync} from 'node:child_process'
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {blockers,correction,fingerprint,recordDecision} from '../src/decisions.ts'
import {save} from '../src/storage.ts'
import {history} from '../src/history.ts'
const cli=(...args:string[])=>JSON.parse(execFileSync(process.execPath,['src/cli.ts',...args],{encoding:'utf8'}))
const demo=cli('report','--demo')
test('all mandatory controls must hold before human review',async()=>{
 const r=structuredClone(demo)
 assert.ok(blockers(r).length)
 await assert.rejects(recordDecision(r,'never.sqlite','approve','check'),/blocked/)
 Object.assign(r,{source:'orchestra',policyHash:'trusted',issues:[],verdict:'SUCCESS',findings:[]})
 r.requirements.forEach(q=>q.status='verified')
 r.tasks.forEach(t=>t.status='done')
 r.checks=['acceptance','build','tests','review','approvals','scope','snapshot','security','workflow_safety','objections','Local workspace'].map(name=>({name,status:'verified'}))
 assert.deepEqual(blockers(r),[])
 const hash=fingerprint(r)
 r.issues=['\x1b[2Jcleared\nready']
 await assert.rejects(recordDecision(r,'never.sqlite','approve','check'),(e:Error)=>!/[\x00-\x1f]/.test(e.message)&&e.message.includes('cleared'))
 r.issues=[]
 r.checks[0].status='stale'
 assert.ok(blockers(r).length)
 assert.notEqual(hash,fingerprint(r))
})
test('minor agent notes reach the report without blocking it',t=>{
 const dir=mkdtempSync(join(tmpdir(),'review-notes-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 const tasks={rev:{role:'senior-reviewer',status:'done',result:{findings:[{severity:'INFORMATIONAL',description:'naming'}]}}}
 writeFileSync(join(dir,'state.json'),JSON.stringify({workflow_id:'wf',requirement:'x',tasks}))
 const r=cli('report',dir)
 assert.ok(r.findings.some(f=>f.id==='note-rev-0'))
 assert.ok(!r.issues.some(i=>i.includes('naming')))
})
test('correction requests stop at retry limits and for unknown outcomes',()=>{
 const r=structuredClone(demo),q=r.requirements[2]
 assert.equal(correction(r,q.id).executionAuthorized,false)
 const t=r.tasks.find(t=>t.files.length)
 q.tasks=[t.id]
 for(const [role,max] of [['developer',3],['planner',5]]){
   t.role=role;t.attempts=max
   assert.equal(correction(r,q.id).disposition,'request-fix')
   t.attempts++
   assert.equal(correction(r,q.id).disposition,'escalate')
 }
 t.status='unknown';t.attempts=1
 assert.equal(correction(r,q.id).disposition,'escalate')
 assert.throws(()=>correction(r,'does-not-exist'))
})
test('history tracks unique reports, retries, failures and recurring flags',t=>{
 const dir=mkdtempSync(join(tmpdir(),'review-history-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 const file=join(dir,'runs.sqlite')
 save(file,demo);save(file,demo)
 const id=save(file,{...demo,id:'second'})
 const reports=history(file)
 assert.equal(reports.length,2)
 assert.equal(reports[0].hash,id)
 assert.equal(reports[0].failures,1)
 assert.equal(reports[0].retries,1)
 assert.equal(reports[0].snapshot,demo.snapshot)
 assert.ok(reports[0].blockers>0)
 assert.ok(reports[0].flags.includes('tests'))
 assert.equal(cli('history','--db',file).length,2)
})
test('stdio MCP exposes counts only and refuses extra arguments',()=>{
 const messages=['initialize','notifications/initialized','tools/list','tools/call','tools/call','approve'].map((method,i)=>
  JSON.stringify({jsonrpc:'2.0',method,id:i===1?undefined:i,params:{name:'review_summary',arguments:i===4?{path:'/'}:{}}}))
 const out=execFileSync(process.execPath,['src/cli.ts','mcp','--demo'],{encoding:'utf8',input:messages.join('\n')+'\n'})
 const replies=out.trim().split('\n').map(x=>JSON.parse(x))
 assert.equal(JSON.parse(replies[2].result.content[0].text).verified,3)
 assert.equal(replies[3].error.code,-32602)
 assert.equal(replies[4].error.code,-32601)
 assert.ok(!out.includes(demo.title))
})
test('validation exit code 2 indicates missing and stale evidence',()=>{
 const p=spawnSync(process.execPath,['src/cli.ts','validate','--demo','--project','examples','--policy','examples/policy.json'],{encoding:'utf8'})
 assert.equal(p.status,2)
 assert.equal(JSON.parse(p.stdout).eligibleForHumanReview,false)
})
