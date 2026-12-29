import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { adapt, providers, parseProviderInput } from '../src/adapters.ts'

test('all provider examples consistently report limited evidence',()=>{
  for(const provider of providers){
    const ext=['github-actions','custom'].includes(provider)?'json':'jsonl'
    const data=readFileSync(new URL('../examples/providers/'+provider+'.'+ext,import.meta.url),'utf8')
    const report=adapt(provider,parseProviderInput(provider,data))
    assert.equal(report.source,provider)
    assert.equal(report.tasks.length,1)
    assert.equal(report.snapshot,'')
    assert.equal(report.checks[0].status,'unverified')
    assert.equal(report.verdict,'UNVERIFIED')
    assert.deepEqual(report.decisions,[])
  }
})
test('Codex retains completed path changes, failed commands and no transcript text',()=>{
  const r=adapt('codex',[
    {type:'thread.started',thread_id:'a'},
    {type:'item.started',item:{type:'command_execution',command:'private-content'}},
    {type:'item.completed',item:{type:'command_execution',exit_code:2,aggregated_output:'private-content'}},
    {type:'item.completed',item:{type:'file_change',status:'failed',changes:[{path:'never-applied'}]}},
    {type:'item.completed',item:{type:'file_change',status:'completed',changes:[{path:'ok.ts'}]}}
  ])
  assert.deepEqual(r.tasks.map(t=>t.status),['failed','failed','observed'])
  assert.deepEqual(r.tasks.flatMap(t=>t.files),['ok.ts'])
  assert.doesNotMatch(JSON.stringify(r),/private-content/)
})
test('Claude tool requests alone and managed hooks without success do not prove edits',()=>{
  const r=adapt('claude-code',[
    {session_id:'a',type:'assistant',message:{content:[{type:'tool_use',id:'op',name:'Edit',input:{file_path:'x'}}]}},
    {session_id:'a',type:'user',message:{content:[{type:'tool_result',tool_use_id:'op',is_error:true,content:'private-content'}]}},
    {session_id:'a',hook_event_name:'PostToolUse',tool_name:'Write',tool_input:{file_path:'unknown'}},
    {session_id:'a',hook_event_name:'PostToolUse',tool_name:'Write',is_error:false,tool_input:{file_path:'reported'}}
  ])
  assert.deepEqual(r.tasks.flatMap(t=>t.files),['reported'])
  assert.equal(r.tasks[1].status,'failed')
  assert.equal(r.tasks[1].operation,'op')
  assert.doesNotMatch(JSON.stringify(r),/private-content/)
})
test('Cursor isolates generation metadata and omits edit contents and email',()=>{
  const r=adapt('cursor',[{conversation_id:'c',generation_id:'g',file_path:'x',hook_event_name:'afterFileEdit',edits:['private-content'],user_email:'private-content'}])
  assert.equal(r.tasks[0].thread,'g')
  assert.deepEqual(r.tasks[0].files,['x'])
  assert.doesNotMatch(JSON.stringify(r),/private-content/)
})
test('jobs distinguish unsuccessful and unknown results and flag pagination',()=>{
  const r=adapt('github-actions',{total_count:3,jobs:[{id:1,run_id:1,conclusion:'failure'},{id:2,run_id:1,conclusion:'skipped'}]})
  assert.deepEqual(r.tasks.map(t=>t.status),['failed','unknown'])
  assert.ok(r.issues.some(i=>i.includes('pagination')))
  assert.throws(()=>adapt('github-actions',{jobs:[{id:1,run_id:1},{id:2,run_id:2}]}))
})
test('custom metadata cannot inject approval or gate results',()=>{
  const task={id:'t',role:'dev',status:'approved'}
  const r=adapt('custom',{id:'w',tasks:[task],verdict:'SUCCESS',snapshot:'fake',checks:[{status:'verified'}],decisions:['approved']})
  assert.equal(r.tasks[0].status,'unknown')
  assert.equal(r.snapshot,'')
  assert.deepEqual(r.decisions,[])
  assert.equal(r.checks[0].status,'unverified')
  assert.throws(()=>adapt('custom',{id:'w',tasks:[task,task]}))
  assert.throws(()=>adapt('custom',{id:'w',tasks:[task],events:[{task:'x',kind:'run'}]}))
})
test('invalid data is rejected with non-sensitive errors',()=>{
  assert.throws(()=>parseProviderInput('cursor','{}\nsecret-content'),/^Error: Invalid provider JSON at line 2$/)
  assert.throws(()=>adapt('codex',[{thread_id:'a'},{thread_id:'b'}]))
  assert.throws(()=>adapt('cursor',[{hook_event_name:'afterFileEdit',file_path:'x'}]))
  assert.throws(()=>adapt('not-a-provider',{}))
  assert.throws(()=>adapt('codex',[]))
})
