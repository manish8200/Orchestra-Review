import {createHash} from 'node:crypto'
import {once} from 'node:events'
import {existsSync,lstatSync,mkdirSync,readdirSync,writeFileSync} from 'node:fs'
import {homedir} from 'node:os'
import {delimiter,dirname,isAbsolute,join,resolve} from 'node:path'
import {createInterface} from 'node:readline/promises'
import {parseArgs} from 'node:util'
import {inside,real} from './correct.ts'
import {changedCoverage} from './coverage.ts'
import {blockers,printable,recordDecision} from './decisions.ts'
import {history} from './history.ts'
import {buildPatch} from './git.ts'
import {buildReport} from './pipeline.ts'
import {validatePolicy} from './policy.ts'
import {serve} from './server.ts'
import {readProof,readRun,save} from './storage.ts'

const usage='review [--project dir] [--run dir] [--base commit] [--links file] [--policy file] [--lcov file | --aisoc coverage] [--aisoc-cli path] [--db file] [--port number] [--approve --note text]'
const finished=['COMPLETED','PARTIALLY_COMPLETED','BLOCKED','FAILED','CANCELLED']
type Data=Record<string,unknown>
const object=(v:unknown):v is Data=>typeof v==='object'&&v!==null&&!Array.isArray(v)
const text=(v:unknown)=>typeof v==='string'?v:''

function latestRun(project:string){
  const base=join(project,'.orchestra','state')
  const runs=existsSync(base)?readdirSync(base).filter(n=>n.startsWith('wf-')&&existsSync(join(base,n,'state.json'))).sort():[]
  if(!runs.length)throw Error('No AI Orchestra run found under '+base)
  const dir=join(base,runs.at(-1)!)
  const state=readRun(dir).state
  if(!object(state)||!finished.includes(text(state.state)))
    throw Error('The latest run '+runs.at(-1)+' is not finished. Finish it or choose another with --run.')
  return dir
}

// scan() accepts only the pinned bundle, so a wrong file found here cannot run.
function findAisoc(project:string){
  const bundle=['node_modules','@manish8200','aisoc','dist','aisoc.mjs']
  for(const dir of (process.env.PATH??'').split(delimiter).map(d=>d.replace(/^"(.*)"$/,'$1'))){
    if(!isAbsolute(dir))continue
    const shim=join(dir,'aisoc')
    for(const file of [join(dir,...bundle),join(dir,'..','lib',...bundle),...existsSync(shim)?[join(dirname(real(shim)),'aisoc.mjs')]:[]]){
      if(existsSync(file)&&!inside(project,real(file)))return real(file)
    }
  }
}

type Test={task:string,command:string,operation:string}
function recordedTests(state:Data){
  const tasks=object(state.tasks)?state.tasks:{}
  const tests=new Map<string,Test>()
  for(const e of Array.isArray(state.evidence)?state.evidence:[]){
    if(!object(e)||e.kind!=='test')continue
    const task=tasks[text(e.task)]
    if(!object(task)||task.role!=='executor'||task.operation_id!==e.operation_id||!text(e.command))continue
    tests.set(text(e.task)+'\n'+text(e.command),{task:text(e.task),command:text(e.command),operation:text(e.operation_id)})
  }
  return [...tests.values()]
}

// Only a person can say which test proves a requirement. Everything else comes from the run.
async function testLinks(state:Data,given:unknown){
  const tests=recordedTests(state)
  const saved:Data=object(given)?{...given}:{}
  const criteria=(Array.isArray(state.acceptance_criteria)?state.acceptance_criteria:[]).filter((c):c is string=>typeof c==='string'&&!!c)
  const prompt=process.stdin.isTTY&&process.stderr.isTTY&&tests.length?createInterface({input:process.stdin,output:process.stderr}):undefined
  const links=[]
  try{
    for(const criterion of criteria){
      let entry=Object.hasOwn(saved,criterion)?saved[criterion]:undefined
      if(entry===undefined&&prompt){
        console.error('\nRequirement: '+printable(criterion))
        let pick=tests.length===1?tests[0]:undefined
        if(!pick){
          tests.forEach((t,i)=>console.error('  '+(i+1)+'. '+printable(t.command)+' (task '+printable(t.task)+')'))
          pick=tests[Number(await prompt.question('Which test run covers it? Number, or Enter to skip: '))-1]
        }else console.error('Test run: '+printable(pick.command))
        const name=pick?(await prompt.question('Name of the test that proves it, or Enter to skip: ')).trim():''
        if(pick&&name)entry=saved[criterion]={test:name,task:pick.task,command:pick.command}
      }
      const want=typeof entry==='string'?{test:entry}:object(entry)?entry:undefined
      if(!want||!text(want.test))continue
      const matches=tests.filter(t=>(!want.task||t.task===want.task)&&(!want.command||t.command===want.command))
      if(matches.length!==1){console.error('Not linked, name one recorded test run for: '+printable(criterion));continue}
      links.push({criterion,...matches[0],test:text(want.test)})
    }
  }finally{prompt?.close()}
  return {links,saved}
}

export async function collect(args:string[]){
  const str={type:'string'} as const
  const {values:v,positionals}=parseArgs({args,allowPositionals:true,options:{
    project:str,run:str,base:str,links:str,policy:str,lcov:str,aisoc:str,'aisoc-cli':str,db:str,port:str,note:str,approve:{type:'boolean'},help:{type:'boolean',short:'h'}
  }})
  if(v.help){console.log('orchestra-review '+usage);return}
  if(positionals.length||v.note&&!v.approve||v.approve&&!v.note?.trim()||v.lcov&&v.aisoc)throw Error(usage)
  const port=Number(v.port??0)
  if(!Number.isInteger(port)||port<0||port>65535)throw Error('Invalid port')
  const project=real(resolve(v.project??'.'))
  if(!lstatSync(project).isDirectory())throw Error('Expected a project directory')
  const home=resolve(process.env.ORCHESTRA_REVIEW_HOME||join(homedir(),'.orchestra-review'))
  if(inside(project,real(home)))throw Error('Review storage must be outside the project')
  const policy=v.policy??join(home,'policy.json')
  if(!existsSync(policy))throw Error('No policy at '+policy+'. Run orchestra-review init first, or pass --policy.')
  validatePolicy(readProof(policy))
  // A coverage file inside the project would change the validated snapshot.
  if(v.lcov&&inside(project,real(resolve(v.lcov))))throw Error('Write the lcov file outside the project')

  const run=v.run?resolve(v.run):latestRun(project)
  const state=readRun(run).state
  if(!object(state)||!/^[A-Za-z0-9_-]{1,180}$/.test(text(state.workflow_id)))throw Error('Expected an AI Orchestra workflow directory')
  const id=text(state.workflow_id)
  const key=createHash('sha256').update(process.platform==='win32'?project.toLowerCase():project).digest('hex')
  const store=join(home,'projects',key)
  const work=join(store,id)
  mkdirSync(work,{recursive:true,mode:0o700})

  const {base,patch,excluded}=buildPatch(project,{base:v.base,since:text(state.created),
    baseline:object(state.baseline_changes)?state.baseline_changes:undefined})
  const patchFile=join(work,'changes.patch')
  writeFileSync(patchFile,patch,{mode:0o600})
  console.error('Run '+id+', compared with '+base.slice(0,12))
  if(excluded.length)console.error('Left out, unchanged since before the run: '+excluded.map(printable).join(', '))

  const remembered=join(work,'links.json')
  const source=v.links??(existsSync(remembered)?remembered:undefined)
  const {links,saved}=await testLinks(state,source?readProof(source):undefined)
  if(!v.links&&Object.keys(saved).length)writeFileSync(remembered,JSON.stringify(saved,null,2),{mode:0o600})
  const snapshot=object(state.snapshots)?text(state.snapshots.validated):''
  let proof:string|undefined
  if(snapshot&&links.length){
    proof=join(work,'proof.json')
    writeFileSync(proof,JSON.stringify({workflowId:id,snapshot,links},null,2),{mode:0o600})
  }

  let coverage=v.aisoc
  if(v.lcov){
    const result=changedCoverage(project,patch,v.lcov)
    if(result.excluded.length)console.error('Not counted as code under test: '+result.excluded.map(printable).join(', '))
    if(result.coverage&&snapshot){
      console.error('Coverage: '+result.coverage.covered+' of '+result.coverage.total+' changed lines')
      coverage=join(work,'coverage.json')
      writeFileSync(coverage,JSON.stringify({workflowId:id,snapshot,coverage:result.coverage},null,2),{mode:0o600})
    }else console.error('Coverage not calculated: '+(result.problems.map(printable).join(', ')||'the run has no validated snapshot'))
  }

  const cli=v['aisoc-cli']??findAisoc(project)
  if(!cli)console.error('AISOC was not found on PATH. Install @manish8200/aisoc@0.5.3 or pass --aisoc-cli.')
  const report=await buildReport(run,{project,policy,proof,patch:patchFile,aisoc:coverage,'aisoc-cli':cli})
  const db=v.db??join(store,'reviews.sqlite')
  const hash=save(db,report)
  const reasons=[...new Set(blockers(report))]
  console.log(reasons.length?'Approval is blocked:\n'+reasons.map(r=>'  - '+printable(r)).join('\n'):'Eligible for your approval.')
  console.log('Report '+hash+'\nDatabase '+db)
  if(reasons.length)process.exitCode=2
  if(v.approve){
    console.log(JSON.stringify(await recordDecision(report,db,'approve',v.note!,undefined,project),null,2))
    return
  }
  if(!process.stdout.isTTY)return
  report.history=history(db).filter(h=>h.workflow===id)
  const server=serve(report,port)
  await once(server,'listening')
  const addr=server.address()
  if(addr&&typeof addr==='object')console.log('Open http://127.0.0.1:'+addr.port+'/  •  Ctrl+C to stop')
}
