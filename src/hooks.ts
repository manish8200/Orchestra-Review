import {createHash, randomUUID} from 'node:crypto'
import {closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, realpathSync, writeSync} from 'node:fs'
import {homedir} from 'node:os'
import {dirname, isAbsolute, join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {adapt,parseProviderInput} from './adapters.ts'
import type {Review} from './types.ts'

const shared=['SessionStart','PostToolUse','SubagentStart','SubagentStop','Stop']
const tools=['Shell','Delete','Edit','Write','Read','MultiEdit','Bash','Grep','Glob','Task','Agent','apply_patch','exec_command','Other']
const digest=(value:string)=>createHash('sha256').update(value).digest('hex')
function eventsFor(provider:string){
  if(provider==='codex')return shared
  if(provider==='claude-code')return [...shared,'PostToolUseFailure']
  if(provider==='cursor')return ['sessionStart','postToolUse','postToolUseFailure','subagentStart','subagentStop','afterFileEdit','stop']
  throw Error('Expected claude-code, cursor or codex')
}
function normalized(name:string){
  return name.slice(0,1).toUpperCase()+name.slice(1)
}
// Windows paths differ by letter case but name the same folder.
function canonical(path:string){
  const real=realpathSync.native(path)
  return process.platform==='win32'?real.toLowerCase():real
}
export function hookPaths(cwd=process.cwd()){
  const home=process.env.ORCHESTRA_REVIEW_HOME||join(homedir(),'.orchestra-review')
  if(!isAbsolute(home))throw Error('Expected an absolute review home')
  const root=join(resolve(home),'hooks',digest(canonical(cwd)))
  return {root,events:join(root,'events'),queue:join(root,'queue')}
}
function privateDirectory(path:string){
  try{mkdirSync(path,{mode:0o700})}
  catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e}
  const s=lstatSync(path)
  if(!s.isDirectory() || (process.getuid && (s.uid!==process.getuid() || (s.mode&0o077)!==0)))
    throw Error('Expected private review directory')
}
// An agent can change folder during a session. Keep its records with the project where the session started.
function sessionProject(provider:string,cwd:string,file:string){
  const root=process.env.CLAUDE_PROJECT_DIR
  if(provider==='claude-code'&&root&&isAbsolute(root))return root
  for(let dir=cwd;;dir=dirname(dir)){
    if(existsSync(join(hookPaths(dir).events,file)))return dir
    if(dirname(dir)===dir)return cwd
  }
}
function writeRecord(path:string,data:unknown,append=false){
  const fd=openSync(path,constants.O_WRONLY|constants.O_CREAT|constants.O_NOFOLLOW|constants.O_NONBLOCK|
    (append?constants.O_APPEND:constants.O_EXCL),0o600)
  try{
    const s=fstatSync(fd)
    const line=Buffer.from(JSON.stringify(data)+'\n')
    if(!s.isFile() || s.nlink!==1 || (process.getuid && (s.uid!==process.getuid() || (s.mode&0o077)!==0))
       || s.size+line.length>16*1024*1024) throw Error('Unsafe or full hook log')
    if(writeSync(fd,line)!==line.length) throw Error('Incomplete hook write')
  }finally{closeSync(fd)}
}
async function capture(provider:string){
  const chunks:Buffer[]=[]
  let size=0
  for await(const chunk of process.stdin){
    size+=chunk.length
    if(size<=4*1024*1024)chunks.push(chunk)
  }
  if(size>4*1024*1024)throw Error('Oversized hook')
  const e=JSON.parse(Buffer.concat(chunks).toString('utf8'))
  const cursor=provider==='cursor'
  const rawId=cursor?e.conversation_id:e.session_id
  const cwd=canonical(process.cwd())
  const matches=(v:unknown)=>typeof v==='string'&&isAbsolute(v)&&canonical(v)===cwd
  if(!eventsFor(provider).includes(e.hook_event_name)||typeof rawId!=='string'||!rawId.trim()||
     (cursor ? !Array.isArray(e.workspace_roots)||!e.workspace_roots.some(matches) : !matches(e.cwd)))
    throw Error('Invalid hook metadata')
  const kind=normalized(e.hook_event_name)
  const session=digest(rawId), createdAt=new Date().toISOString()
  const hashed=(x:unknown)=>typeof x==='string' && x ? digest(x) : undefined
  const data={version:1,provider,session,kind,createdAt,agent:hashed(e.agent_id??(cursor?e.generation_id:undefined)),operation:hashed(e.tool_use_id),
    tool:kind==='AfterFileEdit'?'Edit':tools.includes(e.tool_name)?e.tool_name:'Other',failed:kind==='PostToolUseFailure'||e.is_error===true}
  const key=provider+'-'+session
  const file=key+'.jsonl'
  const {root,events,queue}=hookPaths(sessionProject(provider,process.cwd(),file))
  const home=resolve(root,'../..')
  mkdirSync(home,{recursive:true,mode:0o700})
  for(const dir of [home,join(home,'hooks'),root,events,queue])privateDirectory(dir)
  writeRecord(join(events,file),data,true)
  if(kind==='Stop')writeRecord(join(queue,key+'-'+randomUUID()+'.json'),{version:1,provider,session,createdAt,file})
}
export function readHookReview(provider:string,text:string):Review{
  const allowed=eventsFor(provider).map(normalized)
  const rows=parseProviderInput(provider,text)
  if(!Array.isArray(rows)||!rows.length)throw Error('Empty hook stream')
  const valid=(s:unknown)=>typeof s==='string' && /^[a-f0-9]{64}$/.test(s)
  const tasks:Review['tasks']=[]
  const events=rows.map((r,index)=>{
    if(!r||r.version!==1||r.provider!==provider||!valid(r.session)||r.session!==rows[0].session||
      !allowed.includes(r.kind)||!tools.includes(r.tool)||typeof r.failed!=='boolean'||
      (r.operation!==undefined&&!valid(r.operation))||(r.agent!==undefined&&!valid(r.agent))||
      typeof r.createdAt!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(r.createdAt))
      throw Error('Invalid hook stream')
    const task=r.kind.startsWith('PostToolUse')||r.kind==='AfterFileEdit'?'hook-'+(index+1):''
    if(task)tasks.push({id:task,thread:r.agent||r.session,operation:r.operation,role:provider,files:[],
      objective:r.tool,status:r.failed?'failed':'observed',attempts:0})
    return {task,kind:r.kind,time:r.createdAt,detail:task?r.tool:''}
  })
  const report=adapt('custom',{id:rows[0].session,title:provider+' hook activity',tasks,events:events.map(e=>({kind:e.kind,task:e.task,timestamp:e.time}))})
  return {...report,source:provider,profile:provider,events,tasks}
}
export function command(provider:string){
  const quote=(path:string)=>{
    if(/[\r\n"$`%!]/.test(path))throw Error('Unsupported shell characters in installation path')
    return '"'+path+'"'
  }
  const cli=fileURLToPath(new URL(import.meta.url.endsWith('.ts')?'./cli.ts':'./cli.js',import.meta.url))
  return quote(process.execPath)+' '+quote(cli)+' hooks capture '+provider
}
export function fragment(provider:string){
  const entry={type:'command',command:command(provider),timeout:10}
  const handler=provider==='cursor'?{command:entry.command}:{hooks:[entry]}
  return {version:provider==='cursor'?1:undefined,hooks:Object.fromEntries(eventsFor(provider).map(name=>[name,[handler]]))}
}
export async function hooks(args:string[]){
  const [action,provider]=args
  if(args.length!==2||!['config','capture'].includes(action))throw Error('hooks config|capture claude-code|codex|cursor')
  eventsFor(provider)
  if(action==='config'){console.log(JSON.stringify(fragment(provider),null,2));return}
  // A local recorder failure must never override an existing permission or continuation decision.
  try{await capture(provider)}catch{console.error('Orchestra Review could not record this hook.')}
  console.log('{}')
}
