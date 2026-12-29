import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,writeFileSync,rmSync,readdirSync,realpathSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve,dirname} from 'node:path'
import {spawn,spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {load} from '../src/storage.ts'

function fixture(t){
  const dir=realpathSync(mkdtempSync(join(tmpdir(),'schedule-')))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const cwd=join(dir,'repo')
  mkdirSync(cwd)
  const env={...process.env,ORCHESTRA_REVIEW_HOME:join(dir,'home')}
  delete env.CLAUDE_PROJECT_DIR
  const cli=(args,data={},at=cwd,extra={})=>spawnSync(process.execPath,[resolve('src/cli.ts'),...args],{
    env:{...env,...extra},cwd:at,input:JSON.stringify(data),encoding:'utf8'})
  const run=(...args)=>cli(['schedule','run','--project',cwd,...args])
  return {dir,cwd,cli,run,env}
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
test('a session that changes folder stays with its project',t=>{
  const {cwd,cli,run,dir}=fixture(t)
  const sub=join(cwd,'sub'), other=join(dir,'other')
  mkdirSync(sub);mkdirSync(other)
  const send=(provider,event,at,extra={})=>{
    const p=cli(['hooks','capture',provider],{cwd:at,session_id:'s',hook_event_name:event,tool_name:'Edit'},at,extra)
    assert.equal(p.stderr,'')
  }
  send('codex','PostToolUse',cwd)
  send('codex','Stop',sub)
  const claude={CLAUDE_PROJECT_DIR:cwd}
  send('claude-code','PostToolUse',sub,claude)
  send('claude-code','Stop',other,claude)
  const {reports,db}=JSON.parse(run().stdout)
  assert.equal(reports.length,2)
  for(const hash of reports)assert.deepEqual(load(db,hash).events.map(e=>e.kind),['PostToolUse','Stop'])
})
test('letter case does not split a Windows project',{skip:process.platform!=='win32'},t=>{
  const {cwd,cli,run}=fixture(t)
  const lower=cwd.toLowerCase()
  assert.equal(cli(['hooks','capture','codex'],{cwd:lower,session_id:'s',hook_event_name:'Stop'},lower).stderr,'')
  assert.equal(JSON.parse(run().stdout).reports.length,1)
})
test('watch reports a bad record and keeps running',async t=>{
  const {cwd,cli,run,env}=fixture(t)
  const queue=join(dirname(JSON.parse(run().stdout).db),'queue')
  writeFileSync(join(queue,'codex-'+'a'.repeat(64)+'-0.json'),'')
  cli(['hooks','capture','codex'],{cwd,session_id:'s',hook_event_name:'Stop'})
  const p=spawn(process.execPath,[resolve('src/cli.ts'),'schedule','watch','--project',cwd,'--interval','10'],{cwd,env})
  let out=''
  p.stdout.on('data',d=>out+=d)
  await once(p.stderr,'data')
  // A worker that gave up would exit right after this message.
  const exited=await Promise.race([once(p,'exit').then(()=>true),new Promise(r=>setTimeout(r,1500,false))])
  p.kill()
  if(!exited)await once(p,'exit')
  assert.equal(exited,false)
  const {reports,failed}=JSON.parse(out)
  assert.deepEqual([reports.length,failed],[1,1])
})
test('run requires an explicit policy, and stale data fails closed',t=>{
  const {run}=fixture(t)
  const dir=resolve('examples')
  assert.equal(run('--run',dir).status,1)
  const p=run('--run',dir,'--policy',join(dir,'policy.json'),'--proof',join(dir,'proof.json'))
  assert.equal(p.status,2,p.stderr)
  assert.equal(JSON.parse(p.stdout).workflow.eligibleForHumanReview,false)
})
