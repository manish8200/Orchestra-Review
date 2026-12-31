import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,realpathSync,rmSync,writeFileSync,readFileSync,existsSync,symlinkSync,linkSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {createHash} from 'node:crypto'
import {manage,doctor} from '../src/manage.ts'
import {command} from '../src/hooks.ts'
function setup(t){
  const root=realpathSync(mkdtempSync(join(tmpdir(),'review-test-')))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  return join(root,'settings.json')
}
const sha=(s)=>createHash('sha256').update(s).digest('hex')
const backup=(f)=>f+'.orchestra-review.backup'
const run=(f,provider,action,...extra)=>manage([action,provider,'--file',f,...extra])
const apply=(f,provider,action)=>run(f,provider,action,'--apply')
const json=(f)=>JSON.parse(readFileSync(f,'utf8').replace(/^\uFEFF/,''))
const put=(f,v)=>writeFileSync(f,typeof v==='string'?v:JSON.stringify(v),{mode:0o600})
const foreign=(provider)=>provider==='cursor'?{command:'aisoc'}:{matcher:'Bash',hooks:[{type:'command',command:'aisoc'}]}
const original=(provider)=>({version:1,hooks:{Stop:[foreign(provider)]},other:true})

for(const {provider} of doctor().providers){
  const stop=provider==='cursor'?'stop':'Stop'
  test(provider+' reversible, no duplicate handlers, preserve existing controls',t=>{
    const f=setup(t),old='{"version":1,"hooks":{"Stop":[{"command":"aisoc"}]},"other":true}\n'
    put(f,old)
    assert.equal(run(f,provider,'install').wouldChange,true)
    assert.equal(readFileSync(f,'utf8'),old)
    apply(f,provider,'install');const installed=readFileSync(f,'utf8')
    assert.equal(json(f).hooks.Stop[0].command,'aisoc')
    assert.equal(run(f,provider,'status').managed,true)
    assert.equal(run(f,provider,'status').drift,false)
    assert.equal(apply(f,provider,'install').changed,false)
    assert.equal(readFileSync(f,'utf8'),installed)
    apply(f,provider,'uninstall');assert.equal(readFileSync(f,'utf8'),old)
    assert.equal(existsSync(backup(f)),false)
  })
  test(provider+' unchanged uninstall restores exact bytes',t=>{
    const f=setup(t),old=Buffer.from('\uFEFF{\r\n    "version": 1,\r\n    "temperature": 0.5\r\n}\r\n')
    writeFileSync(f,old,{mode:0o600})
    apply(f,provider,'install')
    assert.ok(readFileSync(f,'utf8').startsWith('\uFEFF'))
    assert.equal(json(f).temperature,0.5)
    apply(f,provider,'uninstall')
    assert.deepEqual(readFileSync(f),old)
  })
  test(provider+' rewritten and extended file keeps every foreign key and handler',t=>{
    const f=setup(t)
    put(f,original(provider))
    apply(f,provider,'install')
    const config=json(f)
    // Move our Stop handler into a group someone else owns.
    if(provider!=='cursor'){
      const mine=config.hooks.Stop.pop()
      config.hooks.Stop[0].hooks.push(...mine.hooks)
    }
    config.hooks.Extra=[foreign(provider)]
    config.hooks[stop].push({...foreign(provider),note:'added'})
    config.added={nested:[1]}
    put(f,config)
    assert.equal(run(f,provider,'status').drift,true)
    assert.equal(run(f,provider,'uninstall').wouldChange,true)
    assert.equal(apply(f,provider,'uninstall').changed,true)
    const expected={...original(provider),added:{nested:[1]}}
    expected.hooks.Extra=[foreign(provider)]
    expected.hooks[stop]=[...(expected.hooks[stop]??[]),{...foreign(provider),note:'added'}]
    assert.deepEqual(json(f),expected)
    assert.equal(existsSync(backup(f)),false)
  })
  test(provider+' old backup and a different recorded command uninstall',t=>{
    const f=setup(t),old=JSON.stringify(original(provider))
    for(const extend of [false,true]){
      put(f,old)
      apply(f,provider,'install')
      const {target,before}=json(backup(f))
      put(backup(f),{target,provider,before})
      if(extend)put(f,{...json(f),added:true})
      apply(f,provider,'uninstall')
      if(extend)assert.deepEqual(json(f),{...original(provider),added:true})
      else assert.equal(readFileSync(f,'utf8'),old)
    }
    put(f,old)
    apply(f,provider,'install')
    const moved='"node" "/moved/cli.js" hooks capture '+provider
    const text=readFileSync(f,'utf8').split(JSON.stringify(command(provider))).join(JSON.stringify(moved))
    put(f,text)
    put(backup(f),{...json(backup(f)),command:moved,after:sha(text)})
    assert.throws(()=>apply(f,provider,'install'),/Run uninstall, then install/)
    put(f,{...json(f),added:true})
    apply(f,provider,'uninstall')
    assert.deepEqual(json(f),{...original(provider),added:true})
  })
  test(provider+' uninstall after outside edits',t=>{
    const f=setup(t),cleared=JSON.stringify(original(provider))
    put(f,cleared)
    apply(f,provider,'install')
    rmSync(f)
    assert.throws(()=>apply(f,provider,'install'),/Run uninstall, then install/)
    apply(f,provider,'uninstall')
    assert.equal(existsSync(f),false)
    assert.equal(existsSync(backup(f)),false)

    put(f,cleared)
    apply(f,provider,'install')
    put(f,cleared)
    assert.throws(()=>apply(f,provider,'install'),/Run uninstall, then install/)
    apply(f,provider,'uninstall')
    assert.equal(readFileSync(f,'utf8'),cleared)
    assert.equal(existsSync(backup(f)),false)

    apply(f,provider,'install')
    const altered=readFileSync(f,'utf8').split('hooks capture '+provider).join('hooks capture '+provider+' --extra')
    for(const [content,message] of [[altered,/was altered/],['{"MARKER":',/not valid strict JSON/]]){
      put(f,content)
      assert.throws(()=>apply(f,provider,'uninstall'),message)
      assert.equal(readFileSync(f,'utf8'),content)
      assert.equal(existsSync(backup(f)),true)
      assert.equal(run(f,provider,'status').drift,true)
    }
  })
  test(provider+' synthetic recording',t=>{
    const old=process.env.CLAUDE_PROJECT_DIR
    process.env.CLAUDE_PROJECT_DIR=join(setup(t),'..')
    t.after(()=>{
      if(old===undefined)delete process.env.CLAUDE_PROJECT_DIR
      else process.env.CLAUDE_PROJECT_DIR=old
    })
    assert.equal(manage(['test',provider]).verdict,'UNVERIFIED')
  })
}
test('refusals name the cause without echoing the file',t=>{
  const f=setup(t)
  const refused=(message)=>assert.throws(()=>apply(f,'codex','install'),e=>{
    assert.match(e.message,message)
    assert.doesNotMatch(e.message,/MARKER/)
    return true
  })
  for(const [content,message] of [
    ['{"MARKER":',/not valid strict JSON/],
    ['{"MARKER":1,"MARKER":2}',/duplicate keys/],
    ['// MARKER\n{}',/comments/],
    ['{"MARKER":9007199254740993}',/not valid strict JSON/],
    ['{"MARKER":1,"__proto__":{}}',/reserved keys/],
    ['{"MARKER":1e400}',/not valid strict JSON/],
    ['{"hooks":{"Stop":"MARKER"}}',/unexpected hooks shape/],
    ['{"hooks":{"Stop":[{"command":"MARKER hooks capture codex"}]}}',/already in the settings/],
    ['{"MARKER":"'+'x'.repeat(1024*1024)+'"}',/oversize/]
  ]){
    put(f,content)
    refused(message)
    assert.equal(readFileSync(f,'utf8'),content)
  }
  put(f,'{"MARKER":1}')
  assert.throws(()=>apply(f,'cursor','install'),/cursor version/)
  for(const content of ['MARKER','{"MARKER":1}',JSON.stringify({provider:'codex',before:null,target:sha(f),command:1})]){
    put(backup(f),content)
    refused(/backup file is invalid/)
  }
  rmSync(backup(f))
  mkdirSync(backup(f)+'.lock')
  assert.throws(()=>apply(f,'codex','install'),e=>e.message.includes(backup(f)+'.lock')&&/no other run is active/.test(e.message))
  assert.equal(existsSync(backup(f)+'.lock'),true)
  rmSync(backup(f)+'.lock',{recursive:true})
  assert.throws(()=>manage(['install','codex','--file','settings.json']),/absolute and normalized/)
  assert.throws(()=>manage(['install','other','--file',f]),/Expected hooks/)
  assert.throws(()=>manage(['install','codex','--file',join(f+'-missing','settings.json')]),/Settings folder does not exist/)
  assert.throws(()=>manage(['install','codex','--file',f,'--force']),/Expected hooks/)
  linkSync(f,f+'2')
  refused(/linked/)
  if(process.platform!=='win32'){
    symlinkSync(f,f+'3')
    assert.throws(()=>manage(['install','codex','--file',f+'3','--apply']),/linked/)
  }
})
test('a different letter case names the same settings file',{skip:process.platform!=='win32'},t=>{
  const f=setup(t),old=JSON.stringify(original('codex'))
  put(f,old)
  apply(f,'codex','install')
  assert.equal(run(f.toUpperCase(),'codex','status').managed,true)
  put(backup(f),{...json(backup(f)),target:sha(f)})
  assert.equal(run(f,'codex','status').managed,true)
  apply(f,'codex','uninstall')
  apply(f,'codex','install')
  apply(f.toUpperCase(),'codex','uninstall')
  assert.equal(readFileSync(f,'utf8'),old)
})
test('uninstall removes only managed new file',t=>{
  const f=setup(t)
  for(const {provider} of doctor().providers){
    apply(f,provider,'install')
    apply(f,provider,'uninstall')
    assert.equal(existsSync(f),false)
    apply(f,provider,'install')
    put(f,JSON.stringify(json(f)))
    apply(f,provider,'uninstall')
    assert.equal(existsSync(f),false)
  }
})
