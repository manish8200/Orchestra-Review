import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,writeFileSync,rmSync,readdirSync,realpathSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve,dirname} from 'node:path'
import {spawn,spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {load} from '../src/storage.ts'
import {worker} from '../src/worker.ts'

function fixture(t){
  const dir=realpathSync.native(mkdtempSync(join(tmpdir(),'schedule-')))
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
test('bad tickets alone never exhaust the worker',t=>{
  const {cwd,cli,run}=fixture(t)
  const queue=join(dirname(JSON.parse(run().stdout).db),'queue')
  writeFileSync(join(queue,'untrusted.json'),'{}')
  for(let i=0;i<5;i++){
    const p=run()
    assert.equal(p.status,1)
    assert.match(p.stderr,/unresolved records/)
  }
  const status=()=>JSON.parse(cli(['schedule','status','--project',cwd]).stdout)
  assert.equal(status().worker.failures,0)
  cli(['hooks','capture','codex'],{cwd,session_id:'s',hook_event_name:'Stop'})
  assert.equal(JSON.parse(run().stdout).reports.length,1)
  assert.equal(status().pending,1)
})
test('a database failure counts toward the retry budget',t=>{
  const {cwd,cli,run}=fixture(t)
  const {db}=JSON.parse(run().stdout)
  mkdirSync(db)
  cli(['hooks','capture','codex'],{cwd,session_id:'s',hook_event_name:'Stop'})
  assert.equal(run().status,1)
  const w=worker(join(dirname(db),'worker.sqlite'))
  const {failures}=w.status()
  w.close()
  assert.equal(failures,1)
  assert.equal(readdirSync(join(dirname(db),'queue')).length,1)
})
test('a failing run shows the redacted error until retries are exhausted',t=>{
  const {dir,run}=fixture(t)
  const args=['--run',join(dir,'token=hunter2'),'--policy',resolve('examples/policy.json')]
  for(let i=1;i<=4;i++){
    const p=run(...args)
    assert.equal(p.status,1)
    assert.match(p.stderr,/ENOENT.*token=\[REDACTED\]/)
    assert.doesNotMatch(p.stderr,/hunter2/)
    assert.equal(/retries exhausted/.test(p.stderr),i===4)
  }
  assert.match(run().stderr,/retry budget exhausted/)
})
test('watch waits for a held lease while status stays usable',async t=>{
  const {cwd,cli,run,env}=fixture(t)
  const w=worker(join(dirname(JSON.parse(run().stdout).db),'worker.sqlite'))
  w.acquire()
  const p=spawn(process.execPath,[resolve('src/cli.ts'),'schedule','watch','--project',cwd,'--interval','10'],{cwd,env})
  try{
    const [message]=await once(p.stderr,'data')
    assert.match(String(message),/Worker busy/)
    const exited=await Promise.race([once(p,'exit').then(()=>true),new Promise(r=>setTimeout(r,1500,false))])
    assert.equal(exited,false)
    const status=cli(['schedule','status','--project',cwd])
    assert.equal(status.status,0,status.stderr)
    assert.ok(JSON.parse(status.stdout).worker.expiry>0)
  }finally{
    w.close()
    if(p.exitCode===null&&p.signalCode===null){p.kill();await once(p,'exit')}
  }
})
test('resume is refused without a terminal',t=>{
  const {cwd,cli}=fixture(t)
  const p=cli(['schedule','resume','--project',cwd])
  assert.equal(p.status,1)
  assert.match(p.stderr,/interactive terminal/)
})
test('registered projects are supervised together and one failure does not stop the rest',t=>{
  const {dir,cwd,cli}=fixture(t)
  const other=join(dir,'other'),gone=join(dir,'gone')
  mkdirSync(other);mkdirSync(gone)
  for(const path of [cwd,gone,other,cwd])assert.equal(cli(['schedule','register','--project',path]).status,0)
  for(const path of [cwd,other])
    assert.equal(cli(['hooks','capture','claude-code'],{cwd:path,session_id:'s',hook_event_name:'Stop'},path).status,0)
  rmSync(gone,{recursive:true})
  const p=cli(['schedule','run','--all'])
  assert.equal(p.status,1)
  assert.match(p.stderr,/gone: ENOENT/)
  const done=p.stdout.trim().split('\n').map(line=>JSON.parse(line))
  assert.deepEqual(done.map(r=>[r.project,r.reports.length]),[[other,1],[cwd,1]])
  assert.equal(cli(['schedule','unregister','--project',gone]).status,0)
  assert.deepEqual(JSON.parse(cli(['schedule','projects']).stdout).projects,[other,cwd])
  assert.equal(cli(['schedule','run','--all']).status,0)
  assert.equal(cli(['schedule','run','--all','--project',cwd]).status,1)
  assert.equal(cli(['schedule','register','--project',dir]).status,1)
})
