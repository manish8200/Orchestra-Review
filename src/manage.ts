import {readFileSync,writeFileSync,lstatSync,realpathSync,renameSync,unlinkSync,mkdirSync,rmdirSync,mkdtempSync,rmSync,readdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,dirname,isAbsolute,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'
import {randomUUID,createHash} from 'node:crypto'
import {command,fragment,readHookReview} from './hooks.ts'
import {strictJSON,object} from './strict.ts'
import {packageVersion} from './setup.ts'
import {parseArgs} from 'node:util'
const providers=['claude-code','codex','cursor']
const hash=(s:string)=>createHash('sha256').update(s).digest('hex')
// Messages are fixed text so that parser output and file contents never reach the terminal.
class Refused extends Error {}
const causes={
  usage:'Expected hooks test PROVIDER, or hooks status|install|uninstall PROVIDER --file PATH [--apply].',
  path:'Settings path must be absolute and normalized, with no links in its folders.',
  folder:'Settings folder does not exist.',
  unsafe:'Refused a linked, oversize or unsafely permitted settings file, backup or folder.',
  json:'Settings file is not valid strict JSON (comments, duplicate keys, reserved keys (__proto__, constructor, prototype), integers beyond the safe range and more than 20000 values or 40 levels are not accepted).',
  shape:'Settings file has an unexpected hooks shape or cursor version.',
  present:'A recorder handler is already in the settings file. Remove it by hand first.',
  backup:'The backup file is invalid or belongs to another file or provider.',
  changed:'A file changed during the operation. Run it again.',
  reinstall:'The installed recorder no longer matches. Run uninstall, then install.',
  altered:'The recorder handler was altered. Remove it by hand, then run uninstall again.',
  trial:'The synthetic hook test did not record as expected.'
}
const refuse=(cause:keyof typeof causes)=>new Refused(causes[cause])
export function doctor(){
  return {version:packageVersion(),node:process.versions.node,platform:process.platform,
    providers:providers.map(provider=>({provider,events:Object.keys(fragment(provider).hooks).length,live:'unknown'})),
    pythonBridge: !!lstatSync(new URL('../bridge/remediate.py',import.meta.url),{throwIfNoEntry:false})?.isFile(),remoteChecks:false}
}
function trial(provider:string){
  const dir=realpathSync(mkdtempSync(join(tmpdir(),'review-smoke-')))
  try{
    const cli=fileURLToPath(new URL(import.meta.url.endsWith('.ts')?'cli.ts':'cli.js',import.meta.url))
    const home=join(dir,'profile'),cwd=join(dir,'work')
    mkdirSync(cwd)
    const env:NodeJS.ProcessEnv={...process.env,ORCHESTRA_REVIEW_HOME:home}
    // Claude Code sets this inside a session, which would file the test events under the real project.
    delete env.CLAUDE_PROJECT_DIR
    for(const kind of ['PostToolUse','Stop']){
      const event={cwd,workspace_roots:[cwd],conversation_id:'test',session_id:'test',tool_input:'PRIVATE_FIXTURE',hook_event_name:provider==='cursor'?kind[0].toLowerCase()+kind.slice(1):kind}
      const r=spawnSync(process.execPath,[cli,'hooks','capture',provider],{cwd,env,input:JSON.stringify(event),encoding:'utf8',timeout:15000})
      if(r.status!==0||r.stdout.trim()!=='{}')throw refuse('trial')
    }
    const root=join(home,'hooks',readdirSync(join(home,'hooks'))[0])
    const log=readFileSync(join(root,'events',readdirSync(join(root,'events'))[0]),'utf8')
    const report=readHookReview(provider,log)
    if(log.includes('PRIVATE_FIXTURE')||report.tasks.length!==1||report.verdict!=='UNVERIFIED'||readdirSync(join(root,'queue')).length!==1)throw refuse('trial')
    return {provider,synthetic:true,recorded:true,verdict:report.verdict}
  }finally{rmSync(dir,{recursive:true,force:true})}
}
function read(file:string){
  const st=lstatSync(file,{throwIfNoEntry:false})
  if(!st)return null
  if(!st.isFile()||st.nlink!==1||st.size>1024*1024||realpathSync(file)!==file||
    (process.getuid&&(st.uid!==process.getuid()||(st.mode&0o022))))throw refuse('unsafe')
  const buf=readFileSync(file)
  try{return new TextDecoder('utf8',{fatal:true,ignoreBOM:true}).decode(buf)}
  catch{throw refuse('json')}
}
const bom=(s:string|null)=>s?.startsWith('\uFEFF')?'\uFEFF':''
function parse(provider:string,source:string|null){
  let config:any
  try{config=strictJSON(source===null?'{}':source.slice(bom(source).length))}
  catch{throw refuse('json')}
  if(!object(config)||('hooks' in config&&!object(config.hooks))||
     (provider==='cursor'&&source!==null&&config.version!==1))throw refuse('shape')
  for(const entries of Object.values(config.hooks??{})){
    if(!Array.isArray(entries)||!entries.every(object))throw refuse('shape')
  }
  return config
}
const serialize=(config:unknown,source:string|null)=>bom(source)+JSON.stringify(config,null,2)+'\n'
const recorded=(provider:string,config:any)=>JSON.stringify(config.hooks??{}).includes(' hooks capture '+provider)
function merge(provider:string,before:string|null){
  const config=parse(provider,before)
  if(recorded(provider,config))throw refuse('present')
  if(provider==='cursor')config.version=1
  config.hooks??={}
  for(const [key,handlers] of Object.entries(fragment(provider).hooks)){
    config.hooks[key]??=[]
    config.hooks[key].push(...handlers)
  }
  const output=serialize(config,before)
  if(Buffer.byteLength(output)>1024*1024)throw refuse('unsafe')
  return output
}
function installedEverywhere(provider:string,config:any,cmd:string){
  return Object.keys(fragment(provider).hooks).every(key=>(config.hooks?.[key]??[])
    .flatMap((e:any)=>provider==='cursor'?[e]:Array.isArray(e.hooks)?e.hooks:[])
    .some((h:any)=>h?.command===cmd))
}
// Removes our handlers in place. Containers go only if this emptied them and the original file lacked them.
function strip(provider:string,config:any,cmd:string,before:any){
  const mine=(h:any)=>object(h)&&h.command===cmd
  let removed=false
  for(const [key,entries] of Object.entries<any[]>(config.hooks??{})){
    let cut=false
    const kept=entries.flatMap(entry=>{
      if(provider==='cursor'){
        if(!mine(entry))return [entry]
        cut=true
        return []
      }
      if(!Array.isArray(entry.hooks)||!entry.hooks.some(mine))return [entry]
      cut=true
      const group={...entry,hooks:entry.hooks.filter((h:any)=>!mine(h))}
      const existed=before.hooks?.[key]?.some((g:any)=>JSON.stringify(g)===JSON.stringify(group))
      return group.hooks.length||existed?[group]:[]
    })
    if(!cut)continue
    removed=true
    if(kept.length||Object.hasOwn(before.hooks??{},key))config.hooks[key]=kept
    else delete config.hooks[key]
  }
  if(removed&&!Object.keys(config.hooks).length&&!('hooks' in before))delete config.hooks
  return removed
}
type Backup={before:string|null,command?:string,after?:string}
const target=(file:string)=>hash(process.platform==='win32'?file.toLowerCase():file)
function backupRecord(provider:string,file:string,saved:string):Backup{
  let state:any
  try{state=strictJSON(saved)}catch{throw refuse('backup')}
  // Older Windows backups hashed the path as typed.
  if(!object(state)||state.provider!==provider||(state.target!==target(file)&&state.target!==hash(file))||!(state.before===null||typeof state.before==='string')||
    ['command','after'].some(k=>k in state&&typeof state[k]!=='string'))throw refuse('backup')
  return state
}
// Older backups have no hash of the installed text, so it is rebuilt from the original.
function untouched(provider:string,state:Backup,current:string|null){
  if(current===null)return false
  if(state.after!==undefined)return hash(current)===state.after
  try{return current===merge(provider,state.before)}catch{return false}
}
// Returns the new file text, null to delete the file, or undefined to leave it as it is.
function removal(provider:string,state:Backup,current:string|null){
  if(current===null)return undefined
  if(untouched(provider,state,current))return state.before
  let before:any
  try{before=parse(provider,state.before)}catch{throw refuse('backup')}
  const config=parse(provider,current)
  if(!strip(provider,config,state.command??command(provider),before)){
    if(recorded(provider,config))throw refuse('altered')
    return undefined
  }
  // Install adds the cursor version to a new file.
  const emptied=Object.keys(config).every(k=>provider==='cursor'&&k==='version')
  return state.before===null&&emptied?null:serialize(config,current)
}
export function manage(args:string[]){
  try{
    const {positionals:[action,provider,...extra],values:{file,apply}}=parseArgs({args,allowPositionals:true,options:{file:{type:'string'},apply:{type:'boolean'}}})
    if(extra.length||!providers.includes(provider))throw refuse('usage')
    if(action==='test'&&!file&&!apply)return trial(provider)
    if(!['status','install','uninstall'].includes(action)||!file||action==='status'&&apply)throw refuse('usage')
    if(!isAbsolute(file)||file!==resolve(file))throw refuse('path')
    if(!lstatSync(dirname(file),{throwIfNoEntry:false}))throw refuse('folder')
    if(realpathSync(dirname(file))!==dirname(file))throw refuse('path')
    const parent=lstatSync(dirname(file))
    if(process.getuid&&(parent.uid!==process.getuid()||parent.mode&0o022))throw refuse('unsafe')
    const backup=file+'.orchestra-review.backup',lock=backup+'.lock'
    if(apply){
      try{mkdirSync(lock,{mode:0o700})}
      catch(e){
        if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e
        throw new Refused('Lock present: '+lock+'. Remove it if no other run is active.')
      }
    }
    try{
      const current=read(file),saved=read(backup)
      const state=saved===null?null:backupRecord(provider,file,saved)
      const drift=!!state&&!untouched(provider,state,current)
      const report={provider,action,managed:!!state,drift,changed:false,preview:!apply}
      if(action==='status')return report
      let next:string|null|undefined
      if(action==='install'){
        if(state){
          const cmd=command(provider)
          if(current===null||(state.command??cmd)!==cmd||!installedEverywhere(provider,parse(provider,current),cmd))throw refuse('reinstall')
          return report
        }
        next=merge(provider,current)
      }else{
        if(!state){
          merge(provider,current)
          return report
        }
        next=removal(provider,state,current)
      }
      if(!apply)return {...report,wouldChange:true}
      const tmp=file+'.'+randomUUID()
      try{
        if(typeof next==='string')writeFileSync(tmp,next,{flag:'wx',mode:0o600,flush:true})
        if(read(file)!==current||read(backup)!==saved)throw refuse('changed')
        if(!state){
          const entry=JSON.stringify({target:target(file),provider,before:current,command:command(provider),after:hash(next as string)})
          if(Buffer.byteLength(entry)>1024*1024)throw refuse('unsafe')
          writeFileSync(backup,entry,{flag:'wx',mode:0o600,flush:true})
          try{renameSync(tmp,file)}
          catch(e){unlinkSync(backup);throw e}
        }else{
          if(next===null)unlinkSync(file)
          else if(next!==undefined)renameSync(tmp,file)
          unlinkSync(backup)
        }
        return {...report,changed:true,managed:!state}
      }finally{if(lstatSync(tmp,{throwIfNoEntry:false}))unlinkSync(tmp)}
    }finally{if(apply)rmdirSync(lock)}
  }catch(e){
    const {code,message}=e as NodeJS.ErrnoException
    if(e instanceof Refused||message==='Unsupported shell characters in installation path')throw e
    if(code?.startsWith('ERR_PARSE_ARGS'))throw refuse('usage')
    throw Error(code?'Hook operation failed: '+code:'Hook operation failed.')
  }
}
