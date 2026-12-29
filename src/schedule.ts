import {parseArgs} from 'node:util'
import {setTimeout as wait} from 'node:timers/promises'
import {join,relative,resolve,isAbsolute,sep} from 'node:path'
import {existsSync,lstatSync,mkdirSync,realpathSync,readdirSync,unlinkSync} from 'node:fs'
import {hookPaths,readHookReview} from './hooks.ts'
import {readProof,readText,redact,save} from './storage.ts'
import {buildReport} from './pipeline.ts'
import {history} from './history.ts'
import {blockers,printable} from './decisions.ts'
import {validatePolicy} from './policy.ts'

const usage='schedule run|status|watch --project <directory> [--run <workflow directory> --policy <file> --proof <file> --patch <file> --aisoc-cli <file> --aisoc <coverage>] [--interval <seconds>]'
const str={type:'string'} as const
function ensure(dir:string){
  mkdirSync(dir,{recursive:true,mode:0o700})
  const stat=lstatSync(dir)
  if(!stat.isDirectory()||realpathSync(dir)!==dir||(process.getuid&&(stat.uid!==process.getuid()||(stat.mode&0o077)!==0)))throw Error('Review storage must be a private directory without symlinks')
}
export async function schedule(args:string[]){
  const {values:v,positionals:[cmd,...extra]}=parseArgs({args,allowPositionals:true,options:{
    project:str,run:str,interval:str,policy:str,proof:str,patch:str,'aisoc-cli':str,aisoc:str
  }})
  if(!v.project||!['run','status','watch'].includes(cmd)||extra.length||v.interval&&cmd!=='watch')throw Error(usage)
  const seconds=Number(v.interval??60)
  if(!Number.isInteger(seconds)||seconds<10||seconds>86400)throw Error('Interval must be 10 to 86400 seconds')
  const project=realpathSync(v.project)
  if(!lstatSync(project).isDirectory())throw Error(usage)
  const {root,queue,events}=hookPaths(project)
  const home=resolve(root,'../..')
  const rel=relative(project,home)
  if(!rel||(!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep)))throw Error('Review storage must be outside the project')
  if(!v.run&&[v.policy,v.proof,v.patch,v.aisoc,v['aisoc-cli']].some(Boolean))throw Error(usage)
  if(v.run){
    if(!v.policy)throw Error('A scheduled Orchestra workflow requires --policy')
    validatePolicy(readProof(v.policy))
  }
  const db=join(root,'reviews.sqlite')
  for(const d of [home,join(home,'hooks'),root,queue,events])ensure(d)
  async function tick(){
    const files=readdirSync(queue).filter(n=>n.endsWith('.json')).sort()
    if(cmd==='status'){console.log(JSON.stringify({pending:files.length,db,recent:existsSync(db)?history(db).slice(0,5).map(({workflow,hash,time})=>({workflow,hash,time})):[]}));return}
    const reports:string[]=[]
    let workflow:unknown=null
    let failed=0
    // A request can name only its own hashed session log, never a workflow or executable.
    for(const file of files){
      if(reports.length>=100)break
      try{
        const m=/^(claude-code|codex|cursor)-([a-f0-9]{64})-[a-f0-9-]{36}\.json$/.exec(file)
        if(!m)throw Error()
        const ticket=join(queue,file)
        const q=JSON.parse(readText(ticket,4096))
        if(q.version!==1||q.provider!==m[1]||q.session!==m[2]||q.file!==m[1]+'-'+m[2]+'.jsonl')throw Error()
        const report=readHookReview(q.provider,readText(join(events,q.file),16*1024*1024))
        if(report.id!==q.session||!report.events.some(e=>e.kind==='Stop'&&e.time===q.createdAt))throw Error()
        reports.push(save(db,report))
        unlinkSync(ticket)
      }catch{failed++}
    }
    if(v.run){
      const r=await buildReport(v.run,{...v,project})
      const reasons=blockers(r)
      workflow={hash:save(db,r),eligibleForHumanReview:!reasons.length,blockerCount:reasons.length}
      if(cmd==='run'&&reasons.length)process.exitCode=2
    }
    console.log(JSON.stringify({db,reports:[...new Set(reports)],workflow,failed,pending:readdirSync(queue).filter(n=>n.endsWith('.json')).length}))
    if(failed)throw Error('Review queue contains unresolved records. Inspect before retrying.')
  }
  do{
    if(cmd!=='watch')return tick()
    // One bad record or a run that is still being written must not end the worker.
    try{await tick()}catch(e){console.error(printable(redact(String((e as Error).message))))}
    await wait(seconds*1000)
  }while(true)
}
