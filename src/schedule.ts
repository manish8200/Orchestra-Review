import {createInterface} from 'node:readline/promises'
import {parseArgs} from 'node:util'
import {setTimeout as wait} from 'node:timers/promises'
import {homedir} from 'node:os'
import {join,relative,resolve,isAbsolute,sep} from 'node:path'
import {existsSync,lstatSync,mkdirSync,realpathSync,readdirSync,renameSync,unlinkSync,writeFileSync} from 'node:fs'
import {hookPaths,readHookReview} from './hooks.ts'
import {readProof,readText,redact,save} from './storage.ts'
import {buildReport} from './pipeline.ts'
import {history} from './history.ts'
import {blockers,printable} from './decisions.ts'
import {validatePolicy} from './policy.ts'
import {exhausted,worker} from './worker.ts'

const usage='schedule run|status|watch|resume --project <directory> [--run <workflow directory> --policy <file> --proof <file> --patch <file> --aisoc-cli <file> --aisoc <coverage>] [--interval <seconds>]\nschedule register|unregister --project <directory> | projects | run|status|watch --all'
const str={type:'string'} as const
function ensure(dir:string){
  mkdirSync(dir,{recursive:true,mode:0o700})
  const stat=lstatSync(dir)
  if(!stat.isDirectory()||realpathSync(dir)!==dir||(process.getuid&&(stat.uid!==process.getuid()||(stat.mode&0o077)!==0)))throw Error('Review storage must be a private directory without symlinks')
}
const inside=(root:string,path:string)=>{
  const rel=relative(root,path)
  return !rel||(!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep))
}
const same=(a:string,b:string)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b
function reviewHome(){
  const home=process.env.ORCHESTRA_REVIEW_HOME||join(homedir(),'.orchestra-review')
  if(!isAbsolute(home))throw Error('Expected an absolute review home')
  return resolve(home)
}
// The list of projects to supervise lives with the review records, outside every project.
function registered():string[]{
  const file=join(reviewHome(),'watched.json')
  if(!existsSync(file))return []
  const list:unknown=JSON.parse(readText(file,1024*1024))
  if(!Array.isArray(list)||!list.every(p=>typeof p==='string'&&isAbsolute(p)))throw Error('Invalid project list '+file)
  return list
}
function register(directory:string,add:boolean){
  const home=reviewHome()
  const path=existsSync(directory)?realpathSync.native(directory):resolve(directory)
  if(add){
    if(!lstatSync(path).isDirectory())throw Error(usage)
    if(inside(path,home))throw Error('Review storage must be outside the project')
  }
  const list=registered().filter(p=>!same(p,path))
  if(add)list.push(path)
  ensure(home)
  const file=join(home,'watched.json')
  writeFileSync(file+'.tmp',JSON.stringify(list,null,2),{mode:0o600})
  renameSync(file+'.tmp',file)
  console.log(JSON.stringify({projects:list}))
}
// One project's failure must not stop the others. Each keeps its own lease and retry budget.
async function scheduleAll(cmd:string,seconds:number){
  do{
    const projects=registered()
    if(!projects.length)console.error('No projects registered. Run schedule register --project <directory>.')
    for(const project of projects){
      try{await schedule([cmd==='watch'?'run':cmd,'--project',project])}catch(e){
        console.error(printable(project+': '+redact(String((e as Error).message))))
        if(cmd!=='watch')process.exitCode=1
      }
    }
    if(cmd!=='watch')return
    await wait(seconds*1000)
  }while(true)
}
export async function schedule(args:string[]){
  const {values:v,positionals:[cmd,...extra]}=parseArgs({args,allowPositionals:true,options:{
    project:str,run:str,interval:str,policy:str,proof:str,patch:str,'aisoc-cli':str,aisoc:str,all:{type:'boolean'}
  }})
  if(!['run','status','watch','resume','register','unregister','projects'].includes(cmd)||extra.length||v.interval&&cmd!=='watch')throw Error(usage)
  const seconds=Number(v.interval??60)
  if(!Number.isInteger(seconds)||seconds<10||seconds>86400)throw Error('Interval must be 10 to 86400 seconds')
  if(cmd==='projects'){
    if(Object.keys(v).length)throw Error(usage)
    console.log(JSON.stringify({projects:registered()}))
    return
  }
  if(v.all){
    if(!['run','status','watch'].includes(cmd)||Object.keys(v).some(k=>k!=='all'&&k!=='interval'))throw Error(usage)
    return scheduleAll(cmd,seconds)
  }
  if(!v.project)throw Error(usage)
  if(cmd==='register'||cmd==='unregister'){
    if(Object.keys(v).length!==1)throw Error(usage)
    return register(v.project,cmd==='register')
  }
  const project=realpathSync(v.project)
  if(!lstatSync(project).isDirectory())throw Error(usage)
  const {root,queue,events}=hookPaths(project)
  const home=resolve(root,'../..')
  if(inside(project,home))throw Error('Review storage must be outside the project')
  if(!v.run&&[v.policy,v.proof,v.patch,v.aisoc,v['aisoc-cli']].some(Boolean))throw Error(usage)
  if(v.run){
    if(!v.policy)throw Error('A scheduled Orchestra workflow requires --policy')
    validatePolicy(readProof(v.policy))
  }
  const db=join(root,'reviews.sqlite')
  for(const d of [home,join(home,'hooks'),root,queue,events])ensure(d)
  const queueWorker=worker(join(root,'worker.sqlite'))
  function notice(kind:Parameters<typeof queueWorker.notice>[0],key:string){
    if(process.env.ORCHESTRA_REVIEW_NOTICES==='1'&&queueWorker.notice(kind,key))console.error('Orchestra Review: '+kind)
  }
  function log(e:unknown){console.error(printable(redact(String((e as Error).message))))}
  // Returns the number of tickets that failed. Anything thrown is a failure of the whole cycle.
  async function tick(){
    const files=readdirSync(queue).filter(n=>n.endsWith('.json')).sort()
    if(cmd==='status'){console.log(JSON.stringify({project,worker:queueWorker.status(),pending:files.length,db,recent:existsSync(db)?history(db).slice(0,5).map(({workflow,hash,time})=>({workflow,hash,time})):[]}));return 0}
    const reports:string[]=[]
    let workflow:unknown=null
    let failed=0
    // A request can name only its own hashed session log, never a workflow or executable.
    for(const file of files){
      if(reports.length>=100)break
      queueWorker.renew()
      const ticket=join(queue,file)
      let report:ReturnType<typeof readHookReview>
      try{
        const m=/^(claude-code|codex|cursor)-([a-f0-9]{64})-[a-f0-9-]{36}\.json$/.exec(file)
        if(!m)throw Error()
        const q=JSON.parse(readText(ticket,4096))
        if(q.version!==1||q.provider!==m[1]||q.session!==m[2]||q.file!==m[1]+'-'+m[2]+'.jsonl')throw Error()
        report=readHookReview(q.provider,readText(join(events,q.file),16*1024*1024))
        if(report.id!==q.session||!report.events.some(e=>e.kind==='Stop'&&e.time===q.createdAt))throw Error()
      }catch{failed++;continue}
      reports.push(save(db,report))
      try{unlinkSync(ticket)}catch{failed++}
    }
    if(v.run){
      queueWorker.renew()
      // A lost lease surfaces when the cycle finishes.
      const beat=setInterval(()=>{try{queueWorker.renew()}catch{}},60000).unref()
      const r=await buildReport(v.run,{...v,project}).finally(()=>clearInterval(beat))
      const reasons=blockers(r)
      const hash=save(db,r)
      workflow={hash,eligibleForHumanReview:!reasons.length,blockerCount:reasons.length}
      notice(r.checks.some(c=>c.status==='stale')?'stale':reasons.length?'blocked':'review-ready',hash)
      if(cmd==='run'&&reasons.length)process.exitCode=2
    }
    console.log(JSON.stringify({project,db,reports:[...new Set(reports)],workflow,failed,pending:readdirSync(queue).filter(n=>n.endsWith('.json')).length}))
    return failed
  }
  const interrupt=()=>{
    try{queueWorker.release();queueWorker.close()}catch{}
    process.exit(130)
  }
  try{
    if(cmd==='resume'){
      if(!process.stdin.isTTY||!process.stderr.isTTY||Object.keys(v).length!==1)throw Error('Owner recovery requires an interactive terminal and --project only')
      const prompt=createInterface({input:process.stdin,output:process.stderr})
      try{
        const key=root.split(sep).at(-1)!.slice(0,12)
        if(await prompt.question('Inspect failed tickets first. Type resume '+key+' to reset only the queue retry counter\n')!=='resume '+key)throw Error('Cancelled')
        queueWorker.resume()
        console.log(JSON.stringify({resumed:true,executionAuthorized:false}))
      }finally{prompt.close()}
      return
    }
    if(cmd==='status'){await tick();return}
    process.once('SIGINT',interrupt)
    do{
      try{queueWorker.acquire()}catch(e){
        if(cmd!=='watch'||(e as Error).message===exhausted)throw e
        log(e)
        await wait(seconds*1000)
        continue
      }
      let failed=0
      try{failed=await tick()}catch(error){
        let count=0
        // A lost lease must not replace the error that ended the cycle.
        try{count=queueWorker.finish(false)}catch(e){if(cmd==='watch')log(e)}
        if(cmd==='watch'||count>=4)log(error)
        if(count>=4){
          notice('retries-exhausted','queue')
          throw Error('Three regular retries exhausted. Ask the owner to inspect queue and evidence before restarting.')
        }
        if(cmd!=='watch')throw error
        if(count)console.error('Retry '+count+' of 3.')
        await wait(seconds*1000)
        continue
      }
      try{queueWorker.finish(true)}catch(e){
        if(cmd!=='watch')throw e
        log(e)
      }
      if(failed){
        // Bad tickets stay queued and never count against the retry budget.
        const message='Review queue contains unresolved records. Inspect before retrying.'
        if(cmd!=='watch')throw Error(message)
        console.error(message)
      }
      if(cmd!=='watch')return
      await wait(seconds*1000)
    }while(true)
  }finally{
    process.off('SIGINT',interrupt)
    try{queueWorker.release()}catch{}
    queueWorker.close()
  }
}
