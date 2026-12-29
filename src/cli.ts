#!/usr/bin/env node
import {spawnSync} from 'node:child_process'
import {packageVersion,setup} from './setup.ts'
import {mcp} from './mcp.ts'
import {parseArgs} from 'node:util'
import {fileURLToPath} from 'node:url'
import {once} from 'node:events'
import {save,load,redact} from './storage.ts'
import {serve,portable} from './server.ts'
import {providers} from './adapters.ts'
import {history} from './history.ts'
import {recordDecision,blockers,correction,printable} from './decisions.ts'
import type {Review} from './types.ts'

async function main(){
  const [action,...args]=process.argv.slice(2)
  if(action==='correct'){
    const script=fileURLToPath(new URL('../bridge/remediate.py',import.meta.url))
    const result=spawnSync(process.platform==='win32'?'python':'python3',['-I',script,...args],{stdio:'inherit',shell:false})
    if(result.error)throw Error('Correction requires Python 3.10 or newer on PATH')
    process.exitCode=result.status??1
    return
  }
  if(action==='hooks')return hooks(args)
  if(action==='updates')return updates(args)
  if(action==='schedule')return schedule(args)
  const str={type:'string'} as const
  const {values:v,positionals:[cmd,dir,...extra]}=parseArgs({allowPositionals:true,options:{
    version:{type:'boolean',short:'v'},demo:{type:'boolean'},patch:str,proof:str,project:str,db:str,hash:str,port:str,help:{type:'boolean',short:'h'},
    'aisoc-cli':str,policy:str,aisoc:str,provider:str,action:str,target:str,note:str,history:{type:'boolean'}
  }})
  if(v.version){console.log(packageVersion());return}
  const usage=[
    'orchestra-review --version | init [--policy file] | policy validate [--policy file]',
    'orchestra-review dashboard --demo',
    'orchestra-review hooks config|capture claude-code|codex|cursor',
    'orchestra-review correct --project root --workflow ID --task ID --operation ID --library path [--enqueue]',
    'orchestra-review updates check|status|enable|disable',
    'orchestra-review schedule run|watch|status --project root [--run dir --policy file --proof file --patch file --aisoc-cli path]',
    '  --aisoc-cli /absolute/path/to/aisoc.mjs runs local scans on the supplied patch',
    'orchestra-review dashboard|report|html|mcp|import|validate|request|decide <run-dir> [--proof file] [--project root] [--patch file]',
    '  [--policy file --aisoc file] [--db file] [--history] [--port number]',
    '  --demo or --db file --hash digest instead of a run directory for display',
    '  --provider '+providers.join('|')+' with an input file',
    '  request --target ID | decide --db file --action approve|reject|fix|comment --note text [--target ID]',
    'orchestra-review history --db file'
  ].join('\n')
  if(!cmd||v.help){console.log(usage);return}
  if(cmd==='init'||cmd==='policy'){
    if(extra.length || (cmd==='init'?dir!==undefined:dir!=='validate') || Object.keys(v).some(k=>k!=='policy') || v.policy==='')throw Error(usage)
    console.log(setup(cmd==='init'?'init':'validate',v.policy))
    return
  }
  if(cmd==='history'&&v.db&&!dir){console.log(JSON.stringify(history(v.db),null,2));return}
  const display=['dashboard','report','html','mcp'].includes(cmd)
  if((!display&&!['import','validate','request','decide'].includes(cmd))||extra.length||
    [dir,v.demo,v.hash].filter(Boolean).length!==1 || (v.hash&&(!display||!v.db||v.proof||v.patch||v['aisoc-cli']||v.policy||v.aisoc||v.provider||v.project)) ||
    (['import','decide'].includes(cmd)&&!v.db) || (v.demo&&(v.proof||v.provider||cmd==='decide')) ||
    (v.port&&cmd!=='dashboard')||(v.aisoc&&!v.policy)||(v.provider&&v.proof)||
    (v.history&&(!display||!v.db))||(cmd==='validate'&&(!v.project||!v.policy))) throw Error(usage)
  const example=fileURLToPath(new URL('../examples/',import.meta.url))
  async function build():Promise<Review>{
    if(v.hash)return load(v.db!,v.hash)
    let result:Review
    if(v.provider){
      result=adapt(v.provider,parseProviderInput(v.provider,readText(dir,16*1024*1024)))
    }else{
      const {state,events}=readRun(v.demo?example:dir)
      const proof=v.demo?example+'proof.json':v.proof
      result=review(state,events,proof?readProof(proof):undefined)
    }
    result.source=v.provider??(v.demo?'demo':'orchestra')
    if(v.patch)attachPatch(result,readPatch(v.patch))
    if(v.project)await compare(result,v.project)
    result.findings=[...analyze(result),...result.findings??[]]
    if(v.policy){
      const policy=readProof(v.policy),evidence=v.aisoc?readProof(v.aisoc):undefined
      result.policyHash=createHash('sha256').update(JSON.stringify([policy,evidence])).digest('hex')
      result.checks.push(...evaluatePolicy(result,policy,evidence))
    }
    return redact(result)
  }
  const r=await build()
  if(cmd==='mcp'){await mcp(r);return}
  if(v.history)r.history=history(v.db!)
  if(cmd==='import'){console.log(save(v.db!,r));return}
  if(cmd==='decide'){console.log(JSON.stringify(await recordDecision(r,v.db!,v.action??'',v.note??'',v.target,v.project),null,2));return}
  if(cmd==='request'){console.log(JSON.stringify(correction(r,v.target??''),null,2));return}
  if(cmd==='validate'){
    const reasons=blockers(r)
    console.log(JSON.stringify({eligibleForHumanReview:!reasons.length,reasons},null,2))
    if(reasons.length)process.exitCode=2
    return
  }
  if(cmd==='report'){console.log(JSON.stringify(r,null,2));return}
  if(cmd==='html'){console.log(portable(r));return}
  const port=Number(v.port??0)
  if(!Number.isInteger(port)||port<0||port>65535)throw Error('Invalid port')
  const server=serve(r,port)
  await once(server,'listening')
  void notify().catch(()=>{})
  const addr=server.address()
  if(addr && typeof addr==='object') console.log('Open http://127.0.0.1:'+addr.port+'/  •  Ctrl+C to stop')
}
main().catch(err=>{console.error(redact(String(err.message)).split('\n').map(printable).join('\n'));process.exitCode=1})
