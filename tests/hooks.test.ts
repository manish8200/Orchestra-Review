import assert from 'node:assert/strict'
import {test} from 'node:test'
import {mkdtempSync,readFileSync,readdirSync,rmSync,mkdirSync,symlinkSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {hookPaths,readHookReview} from '../src/hooks.ts'

const fixture=(t)=>{
  const base=mkdtempSync(join(tmpdir(),'review-hooks-'))
  const old=process.env.ORCHESTRA_REVIEW_HOME
  const claude=process.env.CLAUDE_PROJECT_DIR
  process.env.ORCHESTRA_REVIEW_HOME=join(base,'home')
  delete process.env.CLAUDE_PROJECT_DIR
  t.after(()=>{
    if(old===undefined)delete process.env.ORCHESTRA_REVIEW_HOME
    else process.env.ORCHESTRA_REVIEW_HOME=old
    if(claude!==undefined)process.env.CLAUDE_PROJECT_DIR=claude
    rmSync(base,{recursive:true,force:true})
  })
  mkdirSync(join(base,'second'))
  const run=(action,provider,data)=>{
    const entry=new URL('../src/hooks.ts',import.meta.url).href
    const code='import {hooks} from '+JSON.stringify(entry)+'; await hooks('+JSON.stringify([action,provider])+')'
    const result=spawnSync(process.execPath,['--input-type=module','-e',code],{encoding:'utf8',input:JSON.stringify({
      session_id:'sensitive-id',cwd:process.cwd(),tool_input:'private-content',last_assistant_message:'private-content',...data
    })})
    assert.equal(result.status,0,result.stderr)
    return result
  }
  return {base,run,...hookPaths()}
}

for(const provider of ['claude-code','codex'])test(provider+' minimal capture and Stop queue',t=>{
  const {base,root,events,queue,run}=fixture(t)
  assert.notEqual(root,hookPaths(join(base,'second')).root)
  const config=JSON.parse(run('config',provider,{}).stdout)
  assert.ok(config.hooks.Stop[0].hooks[0].command.endsWith('hooks capture '+provider))
  assert.equal(config.hooks.PreToolUse,undefined)
  assert.deepEqual(readdirSync(base),['second'])
  const action=run('capture',provider,{hook_event_name:'PostToolUse',agent_id:'sensitive-agent',tool_use_id:'sensitive-operation',tool_name:'private-content'})
  assert.deepEqual(JSON.parse(action.stdout),{})
  assert.deepEqual(readdirSync(queue),[])
  assert.equal(run('capture',provider,{hook_event_name:'Stop'}).stdout.trim(),'{}')
  const tickets=readdirSync(queue)
  assert.equal(tickets.length,1)
  const raw=readFileSync(join(queue,tickets[0]),'utf8')
  const record=JSON.parse(raw)
  assert.equal(record.file,provider+'-'+record.session+'.jsonl')
  const log=readFileSync(join(events,record.file),'utf8')
  assert.doesNotMatch(raw+log,/sensitive|private-content/)
  assert.ok(!(raw+log).includes(process.cwd()))
  const report=readHookReview(provider,log)
  assert.equal(report.verdict,'UNVERIFIED')
  assert.equal(report.tasks[0].status,'observed')
  assert.deepEqual(report.events.map(e=>e.kind),['PostToolUse','Stop'])
  assert.throws(()=>readHookReview(provider,log.replace('Other','private-content')))
})

test('Stop alone can be reviewed. Invalid projects fail without a hook decision',t=>{
  const {base,events,run}=fixture(t)
  const mismatch=run('capture','codex',{hook_event_name:'Stop',cwd:join(base,'second')})
  assert.equal(mismatch.stdout.trim(),'{}')
  assert.match(mismatch.stderr,/could not record/)
  run('capture','codex',{hook_event_name:'Stop'})
  const log=readFileSync(join(events,readdirSync(events)[0]),'utf8')
  assert.equal(readHookReview('codex',log).tasks.length,0)
})

test('capture refuses a linked events directory',{skip:process.platform==='win32'},t=>{
  const {base,events,root,run}=fixture(t)
  mkdirSync(root,{recursive:true,mode:0o700})
  symlinkSync(join(base,'second'),events)
  const output=run('capture','codex',{hook_event_name:'Stop'})
  assert.equal(output.stdout.trim(),'{}')
  assert.match(output.stderr,/could not record/)
  assert.deepEqual(readdirSync(join(base,'second')),[])
})

test('Cursor config, scoped edits and stop tickets',t=>{
  const {base,events,queue,run}=fixture(t)
  const config=JSON.parse(run('config','cursor',{}).stdout)
  assert.equal(config.version,1)
  assert.ok(config.hooks.stop[0].command.endsWith('hooks capture cursor'))
  const scope={conversation_id:'private-content',generation_id:'sensitive-id',workspace_roots:[process.cwd()]}
  const bad=run('capture','cursor',{...scope,hook_event_name:'stop',workspace_roots:[join(base,'second')]})
  assert.match(bad.stderr,/could not record/)
  run('capture','cursor',{...scope,hook_event_name:'afterFileEdit',edits:['sensitive'],file_path:'sensitive'})
  assert.equal(run('capture','cursor',{...scope,hook_event_name:'stop'}).stdout.trim(),'{}')
  assert.equal(readdirSync(queue).length,1)
  const log=readFileSync(join(events,readdirSync(events)[0]),'utf8')
  assert.doesNotMatch(log,/private-content|sensitive/)
  const r=readHookReview('cursor',log)
  assert.equal(r.tasks[0].objective,'Edit')
  assert.equal(r.events.at(-1)?.kind,'Stop')
})
