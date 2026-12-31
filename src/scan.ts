import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstat, readFile, realpath } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { snapshot } from './snapshot.ts'
import type { Review } from './types.ts'
import { patchFiles } from './policy.ts'

// SHA-256 of the published @manish8200/aisoc@0.5.2 dist/aisoc.mjs bundle.
// Review this constant and the output contract together before updating.
const digest='2ac5734617d09c195901cd24ac838feb23bd69aa67b73de3e08ebf1a5acb38c5'
const codes=new Map([['allow',0],['block',2],['require_approval',3],['redact',4]])
const checkRun='Check the validated snapshot, patch and AISOC configuration.'
const checkCli='Give --aisoc-cli the absolute path of the unmodified AISOC 0.5.2 dist/aisoc.mjs, outside the project and in its exact letter case, with the unmodified cli.mjs beside it.'
const levels=['LOW','MEDIUM','HIGH','CRITICAL']
function requireValid(ok:unknown):asserts ok {
  if(!ok)throw Error('Unexpected AISOC input or result')
}

export function decisionMetadata(output:string,status:number|null) {
  const d=JSON.parse(output)
  requireValid(status!==null && codes.get(d?.action)===status && d.destination==='external' &&
    typeof d.policyVersion==='string' && /^[a-f0-9]{12}$/.test(d.policyVersion) &&
    ['NONE',...levels].includes(d.riskLevel) && Number.isFinite(d.riskScore) &&
    d.riskScore>=0 && d.riskScore<=100 && Array.isArray(d.detections))
  const detections=d.detections.map((f:{severity:string})=>{
    requireValid(levels.includes(f?.severity))
    return {severity:f.severity}
  })
  return {action:d.action,destination:d.destination,riskLevel:d.riskLevel,policyVersion:d.policyVersion,detections}
}

async function verifyBundle(cli:string,root:string) {
  requireValid(cli.endsWith(sep+'dist'+sep+'aisoc.mjs'))
  const implementation=join(dirname(cli),'cli.mjs')
  const body=await lstat(implementation)
  requireValid(body.isFile() && body.size<16*1024*1024 && await realpath(implementation)===implementation)
  requireValid(createHash('sha256').update(await readFile(implementation)).digest('hex')==='2bbf49594774f8ce44c57e48417f70929b19754a6f29c764feb109093d45004a')
  const file=await lstat(cli)
  requireValid(file.isFile() && file.size<16*1024*1024 && await realpath(cli)===cli)
  const rel=relative(root,cli)
  requireValid(rel.startsWith('..'+sep) || isAbsolute(rel))
  requireValid(createHash('sha256').update(await readFile(cli)).digest('hex')===digest)
}

async function pathToScan(root:string,path:string,deleted:boolean) {
  let current=root
  const parts=path.split('/')
  for(const [i,part] of parts.entries()){
    current=join(current,part)
    const stat=await lstat(current).catch(e=>{
      if(deleted && e.code==='ENOENT')return null
      throw e
    })
    if(!stat)return
    requireValid(i===parts.length-1 ? !deleted && stat.isFile() && stat.nlink===1 : stat.isDirectory())
  }
  requireValid(await realpath(current)===current)
  return current
}

export async function scan(report:Review,project:string,cliPath:string):Promise<unknown> {
  let advice=checkRun
  try{
    requireValid(report.source==='orchestra' && report.id && report.snapshot &&
      report.checks.filter(c=>c.name==='snapshot').length===1 &&
      report.checks.some(c=>c.name==='snapshot'&&c.status==='verified'))
    const files=patchFiles(report)
    requireValid(files && files.length>0 && files.length<=250)
    const root=resolve(project)
    requireValid(await realpath(root)===root)
    advice=checkCli
    requireValid(isAbsolute(cliPath))
    const aisocCli=resolve(cliPath)
    await verifyBundle(aisocCli,root)
    advice=checkRun
    requireValid(await snapshot(root)===report.snapshot)
    const env:NodeJS.ProcessEnv={}
    for(const key of ['HOME','USERPROFILE','APPDATA','LOCALAPPDATA','SystemRoot','XDG_CONFIG_HOME',
      'XDG_DATA_HOME','AISOC_CONFIG','AISOC_DATA_DIR']){
      if(process.env[key])env[key]=process.env[key]
    }
    const scans=[]
    const deadline=Date.now()+120_000
    for(const {path,deleted} of files){
      const file=await pathToScan(root,path,deleted)
      if(!file)continue
      const timeout=Math.min(10000,deadline-Date.now())
      requireValid(timeout>0)
      const result=spawnSync(process.execPath,[aisocCli,'scan','--file',file,'--destination','external','--json'],{
        cwd:dirname(aisocCli),env,encoding:'utf8',timeout,killSignal:'SIGKILL',maxBuffer:1024*1024,
        stdio:['ignore','pipe','pipe'],shell:false,windowsHide:true
      })
      requireValid(!result.error && !result.signal)
      const decision=decisionMetadata(result.stdout,result.status)
      requireValid(!scans.length || decision.policyVersion===scans[0].decision.policyVersion)
      scans.push({path,decision})
    }
    await verifyBundle(aisocCli,root)
    requireValid(scans.length && await snapshot(root)===report.snapshot)
    return {workflowId:report.id,snapshot:report.snapshot,scans}
  }catch{
    // Child output, filesystem errors and parser messages can contain sensitive text.
    throw Error('Live AISOC scan unavailable. '+advice)
  }
}
