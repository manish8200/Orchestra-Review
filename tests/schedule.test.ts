import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,writeFileSync,rmSync,readdirSync,realpathSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve,dirname} from 'node:path'
import {spawnSync} from 'node:child_process'
import {load} from '../src/storage.ts'

function fixture(t){
  const dir=realpathSync(mkdtempSync(join(tmpdir(),'schedule-')))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const cwd=join(dir,'repo')
  mkdirSync(cwd)
  const cli=(args,data={})=>spawnSync(process.execPath,[resolve('src/cli.ts'),...args],{
    env:{...process.env,ORCHESTRA_REVIEW_HOME:join(dir,'home')},cwd,input:JSON.stringify(data),encoding:'utf8'})
  const run=(...args)=>cli(['schedule','run','--project',cwd,...args])
  return {cwd,cli,run}
}
test('all provider Stop events queue independent unverified reports exactly once',t=>{
  const {cli,run,cwd}=fixture(t)
  for(const provider of ['claude-code','cursor','codex']){
    const cursor=provider==='cursor'
    for(const event of cursor?['afterFileEdit','stop']:['PostToolUse','Stop']){
      const p=cli(['hooks','capture',provider],{cwd,conversation_id:'same-id',workspace_roots:[cwd],session_id:'same-id',hook_event_name:event,tool_name:'Edit',tool_input:'secret text'})
      assert.equal(p.status,0,p.stderr)
      assert.equal(p.stdout.trim(),'{}')
    }
  }
  const p=run()
  assert.equal(p.status,0,p.stderr)
  const {reports,db,pending}=JSON.parse(p.stdout)
  assert.equal(pending,0)
  assert.equal(reports.length,3)
  for(const hash of reports){
    const r=load(db,hash)
    assert.equal(r.verdict,'UNVERIFIED')
    assert.equal(r.tasks.length,1)
    assert.doesNotMatch(JSON.stringify(r),/secret text|same-id/)
  }
  assert.deepEqual(JSON.parse(run().stdout).reports,[])
})
test('invalid tickets remain pending and cannot redirect the worker',t=>{
  const {run}=fixture(t)
  const queue=join(dirname(JSON.parse(run().stdout).db),'queue')
  writeFileSync(join(queue,'untrusted.json'),JSON.stringify({file:'../../state.json'}))
  const p=run()
  assert.equal(p.status,1)
  assert.equal(JSON.parse(p.stdout).failed,1)
  assert.equal(readdirSync(queue).length,1)
})
test('run requires an explicit policy, and stale data fails closed',t=>{
  const {run}=fixture(t)
  const dir=resolve('examples')
  assert.equal(run('--run',dir).status,1)
  const p=run('--run',dir,'--policy',join(dir,'policy.json'),'--proof',join(dir,'proof.json'))
  assert.equal(p.status,2,p.stderr)
  assert.equal(JSON.parse(p.stdout).workflow.eligibleForHumanReview,false)
})
