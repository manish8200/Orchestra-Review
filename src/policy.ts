import type { Review, Status } from './types.ts'

type RecordData = Record<string,unknown>
type Check = Review['checks'][number]
const object = (v:unknown):v is RecordData => typeof v==='object' && v!==null && !Array.isArray(v)
const word = (v:unknown):v is string => typeof v==='string' && !!v.trim() && v.trim()===v
const levels=['LOW','MEDIUM','HIGH','CRITICAL']
const check=(rule:string,status:Status,detail:string):Check=>({name:'Policy / '+rule,status,detail})

function settings(raw:unknown) {
  const allowed=['version','requiredChecks','minimumChangedLineCoverage','requireAISOC','aisocPolicyVersion','blockAt','coverageExceptions']
  if(!object(raw) || raw.version!==1 || Object.keys(raw).some(k=>!allowed.includes(k)))
    throw Error('Expected policy version 1 and supported policy fields')
  const names=raw.requiredChecks
  if(!Array.isArray(names) || !names.length || !names.every(word) || new Set(names).size!==names.length)
    throw Error('requiredChecks must contain unique, nonempty check names')
  const coverage=raw.minimumChangedLineCoverage
  if(coverage!==undefined && (typeof coverage!=='number'||!Number.isFinite(coverage)||coverage<0||coverage>100))
    throw Error('Invalid minimumChangedLineCoverage')
  const {requireAISOC,aisocPolicyVersion}=raw
  const level=raw.blockAt===undefined?'HIGH':raw.blockAt
  if(typeof requireAISOC!=='boolean' || !word(level) || !levels.includes(level) ||
     (aisocPolicyVersion!==undefined && !word(aisocPolicyVersion)) ||
     (!requireAISOC && (aisocPolicyVersion!==undefined || raw.blockAt!==undefined)))
    throw Error('Invalid AISOC policy settings')
  const exceptions=raw.coverageExceptions===undefined?[]:raw.coverageExceptions
  if(!Array.isArray(exceptions) || (coverage===undefined&&exceptions.length) || !exceptions.every(isException))
    throw Error('Each coverage exception needs only workflowId, reason and an expires time with a time zone')
  return {names,coverage,requireAISOC,aisocPolicyVersion,level,exceptions}
}

type Exception={workflowId:string,reason:string,expires:string}
function isException(v:unknown):v is Exception {
  return object(v) && Object.keys(v).length===3 && word(v.workflowId) && word(v.reason) && word(v.expires) &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/.test(v.expires) && Number.isFinite(Date.parse(v.expires))
}

// Only a measured shortfall can be excepted. Missing or stale evidence still blocks.
function excepted(result:Check, exceptions:Exception[], workflowId:string):Check {
  const e=exceptions.find(x=>x.workflowId===workflowId && Date.parse(x.expires)>Date.now())
  if(result.status!=='failed'||!e)return result
  return {...result,status:'verified',detail:result.detail+' Excepted until '+e.expires+': '+e.reason}
}

function coverageCheck(raw:unknown, minimum:number):Check {
  const rule='Changed line coverage'
  if(!object(raw) || typeof raw.covered!=='number' || typeof raw.total!=='number' ||
    !Number.isSafeInteger(raw.covered) || !Number.isSafeInteger(raw.total) ||
    raw.total<=0 || raw.covered<0 || raw.covered>raw.total)
    return check(rule,'unverified','Supply covered and total changed executable line counts.')
  return check(rule,raw.covered*100>=minimum*raw.total?'verified':'failed',
    raw.covered+' of '+raw.total+' lines covered. Minimum '+minimum+'%.')
}

// The snapshot excludes these directories. Do not accept them as reviewed paths.
export function patchFiles(report:Review){
  const files=[]
  const seen=new Set<string>()
  if(!report.patch?.length)return
  for(const {path,diff} of report.patch){
    if(!word(path)||seen.has(path)||/[\\:\x00-\x1f\x7f]/.test(path)||
       path.split('/').some(part=>!part||/[. ]$/.test(part)||
         ['.git','.orchestra','node_modules','__pycache__','.venv'].includes(part.toLowerCase()))||
       diff.split('\n',1)[0]!=='diff --git a/'+path+' b/'+path)return
    seen.add(path)
    files.push({path,deleted:/^deleted file mode [0-7]+$/.test(diff.split('\n',2)[1]??'')})
  }
  return files
}

// Project only decision metadata. Never include matched text, descriptions or sanitizedContent in the report.
function scanCheck(report:Review,raw:unknown,options:ReturnType<typeof settings>):Check {
  const missing=(detail:string)=>check('AISOC','unverified',detail)
  if(!Array.isArray(raw)||!raw.length)return missing('Supply AISOC scan results for the changed files.')
  const scans=new Set<string>()
  const versions=new Set<string>()
  let blocked=0, review=0
  for(const scan of raw){
    if(!object(scan)||!word(scan.path)||scans.has(scan.path)||!object(scan.decision))
      return missing('Missing, malformed or duplicate file decisions.')
    scans.add(scan.path)
    const d=scan.decision
    if(!word(d.policyVersion)||!Array.isArray(d.detections)||
       typeof d.action!=='string'||!['allow','block','redact','require_approval'].includes(d.action)||
       d.destination!=='external'||!word(d.riskLevel)||!['NONE',...levels].includes(d.riskLevel))
      return missing('Expected an external AISOC scan with a policy version, risk level and detections.')
    versions.add(d.policyVersion)
    let severe=levels.indexOf(d.riskLevel)>=levels.indexOf(options.level)
    for(const finding of d.detections){
      if(!object(finding)||!word(finding.severity)||!levels.includes(finding.severity))
        return missing('Unrecognized AISOC detection severity.')
      if(levels.indexOf(finding.severity)>=levels.indexOf(options.level))severe=true
    }
    if(severe||d.action==='block'||d.action==='redact')blocked++
    else if(d.action==='require_approval')review++
  }
  if(blocked)return check('AISOC','failed',blocked+' file decisions require blocking, redaction or severity remediation.')
  if(review)return check('AISOC','review',review+' file decisions require independent AISOC approval.')
  if(versions.size!==1 || (options.aisocPolicyVersion && !versions.has(options.aisocPolicyVersion)))
    return check('AISOC','stale','Rescan with the same expected AISOC policy version.')
  if(!report.patch?.length)return missing('Supply a Git patch to identify files requiring a scan.')
  const required=patchFiles(report)?.filter(p=>!p.deleted)??[]
  if(!required.length || required.length!==scans.size || required.some(p=>!scans.has(p.path)))
    return missing('Scan paths must exactly match the non-deleted paths in the supplied patch.')
  return check('AISOC','verified',scans.size+' file decisions allow external use under the configured severity limit.')
}

/** Every returned check is mandatory. Call after workspace comparison and before any approval. */
export function evaluatePolicy(report:Review, policy:unknown, aisoc?:unknown):Review['checks'] {
  const opts=settings(policy)
  const out:Check[]=[]
  for(const name of new Set(['snapshot',...opts.names])){
    const matches=report.checks.filter(c=>c.name===name)
    if(matches.length!==1 || (name==='snapshot'&&!report.snapshot.trim()))
      out.push(check(name,'unverified','A unique source check and a recorded snapshot are required.'))
    else out.push(check(name,matches[0].status,'Source gate '+name+' is '+matches[0].status+'.'))
  }
  const workspace=report.checks.filter(c=>c.name==='Local workspace')
  const stale=workspace.some(c=>c.status!=='verified') || report.requirements.some(r=>r.status==='stale')
  if(stale)out.push(check('Freshness','stale','Workspace or requirement evidence changed. Revalidate first.'))
  const linked=report.requirements.filter(r=>r.status==='verified').length
  const status:Status=report.requirements.some(r=>r.status==='failed')?'failed':
    linked>0 && linked===report.requirements.length?'verified':'unverified'
  out.push(check('Requirement links',status,linked+' of '+report.requirements.length+' requirements verified.'))
  const input=object(aisoc)?aisoc:undefined
  const bound=out[0].status==='verified'&&!stale&&input?.workflowId===report.id&&input.snapshot===report.snapshot
  const invalid=(rule:string)=>input?check(rule,'stale','Evidence requires the matching workflow and validated snapshot.'):
    check(rule,'unverified','No matching evidence supplied.')
  if(opts.coverage!==undefined)
    out.push(bound ? excepted(coverageCheck(input?.coverage,opts.coverage),opts.exceptions,report.id) : invalid('Changed line coverage'))
  if(opts.requireAISOC || input?.scans!==undefined)
    out.push(bound ? scanCheck(report,input?.scans,opts) : invalid('AISOC'))
  return out
}

export function validatePolicy(input:unknown):void {
  settings(input)
}
