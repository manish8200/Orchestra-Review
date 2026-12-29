import type { Review } from './types.ts'

export const providers = ['codex', 'claude-code', 'cursor', 'github-actions', 'custom']
type Row = Record<string, unknown>
type Task = Review['tasks'][number]
const asText = (value:unknown) => typeof value === 'string' ? value : ''
const asId = (value:unknown) => Number.isSafeInteger(value) ? String(value) : asText(value).trim()
function required(value:unknown) {
  const key = asId(value)
  if (!key || key.length > 256 || /[\x00-\x1f]/.test(key)) throw Error('Missing or invalid provider identifier')
  return key
}
function object(value:unknown):Row {
  if (!value || Array.isArray(value) || typeof value !== 'object') throw Error('Expected a provider record')
  return value as Row
}
function list(value:unknown) {
  if (!Array.isArray(value) || value.length > 50_000) throw Error('Expected a bounded list of provider records')
  return value
}
function json(text:string, location:string):unknown {
  try { return JSON.parse(text) } catch { throw Error('Invalid provider JSON at '+location) }
}
export function parseProviderInput(provider:string,text:string):unknown {
  if (!providers.includes(provider)) throw Error('Unknown provider')
  if (Buffer.byteLength(text) > 16 * 1024 * 1024) throw Error('Provider input exceeds 16 MiB')
  if (provider === 'custom' || provider === 'github-actions' || text.trimStart().startsWith('['))
    return json(text,'document')
  const result:unknown[] = []
  let line=0
  for (const [raw] of text.matchAll(/[^\n]*\n|[^\n]+$/g)) {
    line++
    if (!raw.trim()) continue
    if (result.length >= 50_000) throw Error('Too many provider records')
    result.push(json(raw,'line '+line))
  }
  return result
}

function paths(value:unknown):string[] {
  return [...new Set(list(value).map(path=>{
    if (!asText(path).trim()) throw Error('Invalid provider path')
    return asText(path)
  }))]
}
function attempts(n:unknown) {
  if (n === undefined) return 0
  if (typeof n !== 'number'|| !Number.isSafeInteger(n) || n<0) throw Error('Invalid attempt count')
  return n
}

// Project an allowlist of metadata. Never forward messages, tool bodies, shell commands or output.
export function adapt(provider:string,input:unknown):Review {
  if (!providers.includes(provider)) throw Error('Unknown provider')
  const note='External activity only. Acceptance evidence and a validated Orchestra snapshot are unavailable.'
  const r:Review={version:1,id:'',source:provider,profile:provider,title:provider+' activity',verdict:'UNVERIFIED',snapshot:'',
    requirements:[],tasks:[],events:[],checks:[{name:'External provenance',status:'unverified',detail:note}],
    decisions:[],issues:[note]}
  const ids=new Set<string>()
  function identify(value:unknown) {
    const id=required(value)
    if(r.id && r.id!==id) throw Error('Mixed provider sessions or runs')
    r.id=id
  }
  function add(task:Task) {
    if(ids.has(task.id)) throw Error('Duplicate provider task')
    ids.add(task.id)
    r.tasks.push(task)
    if(task.status==='failed') r.issues.push(task.id+' · failed')
  }
  function event(row:Row,kind:string,task='',detail='') {
    if(r.events.length>=100_000) throw Error('Too many provider events')
    r.events.push({kind,task,detail,time:asText(row.timestamp)||asText(row.started_at)})
  }
  if(provider==='github-actions') {
    const data=object(input)
    for(const raw of list(data.jobs)) {
      const j=object(raw)
      identify(j.run_id)
      const id=required(j.id), objective=asText(j.name)||'Workflow job'
      const status=j.status==='completed' && j.conclusion==='success'?'done':
        ['failure','cancelled','timed_out','action_required','startup_failure'].includes(asText(j.conclusion))?'failed':'unknown'
      add({id,role:'CI job',objective,status,attempts:attempts(j.run_attempt),files:[]})
      event(j,'job',id,asText(j.conclusion)||asText(j.status))
      for(const rawStep of list(j.steps??[])){
        const step=object(rawStep)
        event(step,'step',id,[asText(step.name),asText(step.conclusion)].filter(Boolean).join(' · '))
      }
    }
    if(data.total_count!==undefined && data.total_count!==r.tasks.length) r.issues.push('Incomplete jobs export. Check pagination.')
  } else if(provider==='custom') {
    const data=object(input)
    identify(data.id)
    r.title=asText(data.title)||r.title
    for(const raw of list(data.tasks)) {
      const t=object(raw)
      const status=['done','failed','running','pending'].includes(asText(t.status)) ? asText(t.status) : 'unknown'
      add({id:required(t.id),role:required(t.role),objective:asText(t.objective),status,attempts:attempts(t.attempts),
        thread:asId(t.thread)||undefined,parent:asId(t.parent)||undefined,operation:asId(t.operation)||undefined,files:paths(t.files??[])})
    }
    for(const raw of list(data.events??[])){
      const e=object(raw), task=asId(e.task)
      if(task && !ids.has(task)) throw Error('Unknown task in custom event')
      event(e,required(e.kind),task)
    }
  } else {
    // An observed action is not proof that the whole turn succeeded.
    const rows=list(input).map(object)
    for(const e of rows){
      const key=provider==='codex'?e.thread_id:provider==='cursor'?required(e.conversation_id):required(e.session_id)
      if(key!==undefined) identify(key)
    }
    if(!r.id) throw Error('Missing provider session identifier')
    let sequence=0
    for(const e of rows) {
      const kind=required(provider==='cursor'?e.hook_event_name:provider==='codex'?e.type:e.hook_event_name??e.type)
      const thread=asId(e.agent_id)||asId(e.generation_id)||r.id
      function observed(name:string, files:string[], failed:boolean, operation?:string) {
        const id='event-'+(++sequence)
        add({id,role:provider,objective:name,thread,operation:operation||undefined,
          status:failed?'failed':'observed',attempts:0,files})
        event(e,kind,id,name)
      }
      if(provider==='codex' && kind==='item.completed'){
        const item=object(e.item)
        const failed=item.status==='failed'||(typeof item.exit_code==='number' && item.exit_code!==0)
        const changed=item.type==='file_change' && !failed && item.status==='completed' ?
          paths(list(item.changes).map(c=>object(c).path)):[]
        observed(required(item.type),changed,failed,asId(item.id))
      }else if(provider==='cursor' && ['afterFileEdit','afterTabFileEdit'].includes(kind)){
        observed(kind,paths([e.file_path]),false,asId(e.tool_use_id))
      }else if(provider==='claude-code' && kind==='assistant' && e.message){
        const blocks=list(object(e.message).content)
        const calls=blocks.map(object).filter(b=>b.type==='tool_use')
        for(const b of calls) observed(required(b.name)+' request',[],false,asId(b.id))
        if(!calls.length) event(e,kind)
      }else if(provider==='claude-code' && kind==='user' && e.message && Array.isArray(object(e.message).content)){
        const failures=list(object(e.message).content).map(object).filter(b=>b.type==='tool_result' && b.is_error===true)
        for(const b of failures) observed('Tool failure',[],true,asId(b.tool_use_id))
        if(!failures.length) event(e,kind)
      }else if(provider==='claude-code' && kind==='PostToolUse'){
        const tool=required(e.tool_name)
        const failed=e.is_error===true || !!e.error
        // A managed post-hook can fire for unsuccessful tools. Require explicit success for paths.
        const changed=!failed && e.is_error===false && ['Write','Edit','MultiEdit'].includes(tool)
          ? paths([object(e.tool_input).file_path]):[]
        observed(tool,changed,failed,asId(e.tool_use_id))
      }else if(['error','turn.failed','PostToolUseFailure','postToolUseFailure'].includes(kind) ||
        e.is_error===true || e.status==='error' || e.status==='failed'){
        observed(kind,[],true,asId(e.tool_use_id))
      }else event(e,kind)
    }
    if(!r.tasks.length) r.issues.push('No supported action records. Timeline metadata only.')
  }
  if(!r.id || (!r.events.length && !r.tasks.length)) throw Error('Empty provider export')
  return r
}
