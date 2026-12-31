import assert from 'node:assert/strict'
import {test} from 'node:test'
import {existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,realpathSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawn,spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {setTimeout as wait} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'
import {DatabaseSync} from 'node:sqlite'
import {worker} from '../src/worker.ts'

const cli=fileURLToPath(new URL('../src/cli.ts',import.meta.url))
const example=fileURLToPath(new URL('../examples/',import.meta.url))
const providers=['claude-code','codex','cursor']

function fixture(t){
  const base=realpathSync.native(mkdtempSync(join(tmpdir(),'review-accept-')))
  t.after(()=>rmSync(base,{recursive:true,force:true,maxRetries:5}))
  const home=join(base,'home'),project=join(base,'project'),conf=join(base,'conf')
  mkdirSync(project)
  // the product refuses group-writable settings, which umask 002 would otherwise produce
  mkdirSync(conf,{mode:0o700})
  // some Node 24 releases warn about node:sqlite on stderr
  const env:NodeJS.ProcessEnv={...process.env,ORCHESTRA_REVIEW_HOME:home,NODE_NO_WARNINGS:'1'}
  delete env.CLAUDE_PROJECT_DIR
  delete env.ORCHESTRA_REVIEW_NOTICES
  const run=(args,extra={})=>spawnSync(process.execPath,[cli,...args],{cwd:project,env:{...env,...extra},encoding:'utf8',timeout:20000})
  const root=()=>join(home,'hooks',readdirSync(join(home,'hooks'))[0])
  const queue=()=>readdirSync(join(root(),'queue')).sort()
  const stop=session=>{
    const r=spawnSync(process.execPath,[cli,'hooks','capture','codex'],{cwd:project,env,encoding:'utf8',input:JSON.stringify({session_id:session,cwd:project,hook_event_name:'Stop'})})
    assert.equal(r.stderr,'')
  }
  const schedule=(cmd,args=[],extra={})=>run(['schedule',cmd,'--project',project,...args],extra)
  const state=()=>JSON.parse(schedule('status').stdout)
  return {base,home,project,conf,env,run,root,queue,stop,schedule,state}
}
function settings(t){
  const f=fixture(t)
  const file=join(f.conf,'settings.json')
  const hooks=(action,provider,...more)=>f.run(['hooks',action,provider,'--file',file,...more])
  const ok=(action,provider,...more)=>{
    const r=hooks(action,provider,...more)
    assert.equal(r.status,0,r.stderr)
    return JSON.parse(r.stdout)
  }
  const files=()=>Object.fromEntries(readdirSync(f.conf,{withFileTypes:true}).map(e=>[e.name,e.isFile()?readFileSync(join(f.conf,e.name),'base64'):'dir']))
  const read=()=>JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''))
  const refused=(args,message)=>{
    const before=files()
    const r=hooks(...args as [string,string])
    assert.equal(r.status,1,args.join(' ')+' '+r.stdout)
    assert.match(r.stderr,message)
    assert.deepEqual(files(),before)
    return r
  }
  const write=text=>writeFileSync(file,text,{mode:0o600})
  return {...f,file,hooks,ok,files,read,refused,write}
}
const handler=(provider,command)=>provider==='cursor'?{command}:{hooks:[{type:'command',command}]}
const original=provider=>({...(provider==='cursor'?{version:1}:{}),model:'a',hooks:{Stop:[handler(provider,'echo keep')],stop:[handler(provider,'echo drop')],Other:[]}})

for(const provider of providers){
  test(provider+' restores bytes, previews without writing and is idempotent',t=>{
    const s=settings(t)
    const text='\uFEFF'+JSON.stringify(original(provider),null,4).replaceAll('\n','\r\n')+'\r\n\r\n'
    s.write(text)
    const start=s.files()
    assert.equal(s.ok('install',provider).wouldChange,true)
    assert.deepEqual(s.files(),start)
    assert.equal(s.ok('install',provider,'--apply').changed,true)
    const installed=s.files()
    assert.equal(s.ok('install',provider,'--apply').changed,false)
    assert.equal(s.ok('uninstall',provider).wouldChange,true)
    assert.equal(s.ok('status',provider).drift,false)
    assert.deepEqual(s.files(),installed)
    assert.equal(s.ok('uninstall',provider,'--apply').changed,true)
    assert.deepEqual(s.files(),start)
    assert.equal(s.ok('uninstall',provider,'--apply').changed,false)
    assert.deepEqual(s.files(),start)

    rmSync(s.file)
    s.ok('install',provider,'--apply')
    s.ok('uninstall',provider,'--apply')
    assert.deepEqual(s.files(),{})
  })

  test(provider+' uninstall keeps later user edits and removes only our handlers',t=>{
    const s=settings(t)
    s.write(JSON.stringify(original(provider)))
    s.ok('install',provider,'--apply')
    const edit=config=>{
      config.hooks.stop.splice(config.hooks.stop.findIndex(h=>JSON.stringify(h).includes('echo drop')),1)
      config.model='b'
      config.added={nested:[1]}
      return config
    }
    const ours=config=>Object.values<any[]>(config.hooks).flat().filter(h=>JSON.stringify(h).includes(' hooks capture '))
    const current=edit(s.read()),expected=edit(original(provider))
    const event=provider==='cursor'?'sessionStart':'SessionStart'
    current.hooks[event].push(handler(provider,'echo new'))
    expected.hooks[event]=[handler(provider,'echo new')]
    // a user handler placed inside the group we added
    if(provider!=='cursor'){
      const mine=ours(current).find(g=>current.hooks.PostToolUse.includes(g))
      mine.hooks.push({type:'command',command:'echo inside'})
      expected.hooks.PostToolUse=[{hooks:[{type:'command',command:'echo inside'}]}]
    }
    s.write(JSON.stringify(current))
    assert.equal(s.ok('status',provider).drift,true)
    s.ok('uninstall',provider,'--apply')
    assert.deepEqual(s.read(),expected)
    assert.deepEqual(Object.keys(s.files()),['settings.json'])
    const left=s.files()
    assert.equal(s.ok('uninstall',provider,'--apply').changed,false)
    assert.deepEqual(s.files(),left)
  })

  test(provider+' refusals leave settings, backup and folder unchanged',t=>{
    const s=settings(t)
    const apply=(action,who=provider)=>[action,who,'--apply']
    for(const bad of ['{ // no\n}','{"a":1,"a":2}','{"hooks":[]}','{"hooks":{"Stop":{}}}']){
      s.write(bad)
      s.refused(apply('install'),/not valid strict JSON|unexpected hooks shape/)
    }
    // small enough to read, too large once copied into the backup
    s.write(JSON.stringify({version:1,pad:'\\'.repeat(300000)}))
    s.refused(apply('install'),/oversize/)

    s.write(JSON.stringify(original(provider)))
    mkdirSync(s.file+'.orchestra-review.backup.lock')
    const locked=s.refused(apply('install'),/Lock present/)
    assert.ok(locked.stderr.includes(s.file+'.orchestra-review.backup.lock'))
    rmSync(s.file+'.orchestra-review.backup.lock',{recursive:true})

    s.ok('install',provider,'--apply')
    for(const other of providers.filter(p=>p!==provider))
      for(const action of ['install','uninstall'])s.refused(apply(action,other),/backup file is invalid or belongs/)

    s.write(readFileSync(s.file,'utf8').replaceAll(' hooks capture '+provider,' hooks capture '+provider+' --edited'))
    s.refused(apply('uninstall'),/was altered/)
    s.refused(apply('install'),/no longer matches/)
    rmSync(s.file+'.orchestra-review.backup')
    s.refused(apply('install'),/already in the settings file/)
    s.refused(apply('uninstall'),/already in the settings file/)
  })

  test(provider+' installed command records through the shell',t=>{
    const s=settings(t)
    s.ok('install',provider,'--apply')
    const stop=provider==='cursor'?'stop':'Stop'
    const entry=s.read().hooks[stop][0]
    const r=spawnSync(provider==='cursor'?entry.command:entry.hooks[0].command,{shell:true,cwd:s.project,env:s.env,encoding:'utf8',
      input:JSON.stringify({session_id:'one',conversation_id:'one',cwd:s.project,workspace_roots:[s.project],hook_event_name:stop})})
    assert.equal(r.status,0,r.stderr)
    assert.equal(r.stdout.trim(),'{}')
    assert.equal(s.queue().length,1)
  })
}

test('each good ticket is processed beside a malformed one for six cycles',t=>{
  const f=fixture(t)
  f.stop('seed')
  writeFileSync(join(f.root(),'queue','bad.json'),'not json')
  for(let i=0;i<6;i++){
    if(i)f.stop('cycle-'+i)
    const r=f.schedule('run')
    assert.equal(r.status,1)
    const out=JSON.parse(r.stdout)
    assert.equal(out.reports.length,1)
    assert.equal(out.failed,1)
    assert.deepEqual(f.queue(),['bad.json'])
    assert.equal(f.state().worker.failures,0)
  }
})

test('exit codes separate clean, bad ticket, blocked workflow and both',t=>{
  const f=fixture(t)
  writeFileSync(join(f.base,'policy.json'),readFileSync(join(example,'policy.json')))
  const blocked=['--run',example,'--policy',join(f.base,'policy.json')]
  const notices={ORCHESTRA_REVIEW_NOTICES:'1'}
  f.stop('one')
  const clean=f.schedule('run')
  assert.equal(clean.status,0,clean.stderr)

  const first=f.schedule('run',blocked,notices)
  assert.equal(first.status,2,first.stderr)
  assert.equal(JSON.parse(first.stdout).workflow.eligibleForHumanReview,false)
  assert.equal(first.stderr.match(/Orchestra Review: (blocked|stale)/g)?.length,1,first.stderr)
  const again=f.schedule('run',blocked,notices)
  assert.equal(again.status,2,again.stderr)
  assert.doesNotMatch(again.stderr,/Orchestra Review:/)
  const quiet=f.schedule('run',blocked)
  assert.doesNotMatch(quiet.stderr,/Orchestra Review:/)

  writeFileSync(join(f.root(),'queue','bad.json'),'{}')
  const bad=f.schedule('run')
  assert.equal(bad.status,1,bad.stderr)
  const both=f.schedule('run',blocked)
  assert.equal(both.status,1,both.stderr)
  assert.equal(JSON.parse(both.stdout).workflow.eligibleForHumanReview,false)
  assert.equal(f.state().worker.failures,0)
})

test('a second worker is refused while the lease is held',t=>{
  const f=fixture(t)
  f.stop('one')
  f.schedule('status')
  const holder=worker(join(f.root(),'worker.sqlite'))
  // closed here because the fixture's cleanup hook runs first and Windows cannot remove an open database
  try{
    holder.acquire()
    const r=f.schedule('run')
    assert.equal(r.status,1)
    assert.match(r.stderr,/Worker busy/)
    assert.equal(f.queue().length,1)
    holder.release()
    assert.equal(f.schedule('run').status,0)
  }finally{holder.close()}
})

test('watch survives a cycle failure and a lost lease, then processes tickets',{timeout:40000},async t=>{
  const f=fixture(t)
  f.stop('one')
  f.stop('two')
  // a directory in place of the review database fails the whole cycle
  const db=join(f.root(),'reviews.sqlite')
  mkdirSync(db)
  const child=spawn(process.execPath,[cli,'schedule','watch','--project',f.project,'--interval','10'],{env:f.env})
  const closed=once(child,'close')
  let out='',err=''
  child.stdout.on('data',d=>{out+=d})
  child.stderr.on('data',d=>{err+=d})
  const until=async done=>{
    for(const end=Date.now()+15000;!done();await wait(50)){
      assert.equal(child.exitCode,null,err)
      assert.ok(Date.now()<end,'timed out: '+out+err)
    }
  }
  const sql=text=>{
    const lease=new DatabaseSync(join(f.root(),'worker.sqlite'))
    try{lease.exec(text)}finally{lease.close()}
  }
  try{
    await until(()=>err.includes('Retry 1 of 3.'))
    assert.equal(f.queue().length,2)
    rmSync(db,{recursive:true})
    // another owner takes the lease at the first renewal
    sql("CREATE TRIGGER steal AFTER UPDATE OF expiry ON worker WHEN OLD.lease=NEW.lease BEGIN UPDATE worker SET lease='other',expiry=0; END")
    await until(()=>err.includes('Worker lease expired'))
    assert.equal(f.queue().length,1)
    sql('DROP TRIGGER steal')
    await until(()=>out.includes('"pending":0'))
    await wait(500)
    assert.equal(child.exitCode,null,err)
    assert.equal(f.queue().length,0)
    assert.equal(f.state().worker.failures,0)
    assert.ok(existsSync(db))
  }finally{
    child.kill()
    await closed
  }
})
