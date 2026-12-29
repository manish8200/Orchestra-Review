import {createHash} from 'node:crypto'
import {review} from './review.ts'
import {readRun,readProof,readPatch,redact,readText} from './storage.ts'
import {attachPatch} from './patch.ts'
import {compare} from './snapshot.ts'
import {analyze} from './analysis.ts'
import {adapt,parseProviderInput} from './adapters.ts'
import {evaluatePolicy,validatePolicy} from './policy.ts'
import {scan} from './scan.ts'
import type {Review} from './types.ts'

export type Options={
  project?:string, policy?:string, proof?:string, aisoc?:string, patch?:string,
  provider?:string, demo?:boolean, 'aisoc-cli'?:string
}
export async function buildReport(dir:string,v:Options):Promise<Review>{
  let result:Review
  const cli=v['aisoc-cli']
  if(cli&&(!v.policy||!v.patch||!v.project||v.demo||v.provider))
    throw Error('Live AISOC requires an Orchestra run, --policy, --patch and --project')
  if(v.aisoc&&!v.policy)throw Error('Supply --policy for scan evidence')
  const policy=v.policy?readProof(v.policy):undefined
  if(v.policy)validatePolicy(policy)
  if(v.provider){
    result=adapt(v.provider,parseProviderInput(v.provider,readText(dir,16*1024*1024)))
  }else{
    const {state,events}=readRun(dir)
    result=review(state,events,v.proof?readProof(v.proof):undefined)
  }
  result.source=v.provider??(v.demo?'demo':'orchestra')
  if(v.patch)attachPatch(result,readPatch(v.patch))
  if(v.project)await compare(result,v.project)
  result.findings=[...analyze(result),...result.findings??[]]
  if(v.policy){
    let evidence=v.aisoc?readProof(v.aisoc):undefined
    if(cli){
      let coverage:unknown
      if(evidence!==undefined){
        const e=evidence as Record<string,unknown>
        if(!e||e.workflowId!==result.id||e.snapshot!==result.snapshot||!result.snapshot||!e.coverage||'scans' in e)
          throw Error('With --aisoc-cli, supply only snapshot-bound coverage using --aisoc')
        coverage=e.coverage
      }
      try{
        const live=await scan(result,v.project!,cli)
        evidence={...(live as object),coverage}
      }catch{
        evidence=undefined
        result.checks.push({name:'Live scan',status:'unverified',detail:'AISOC unavailable or snapshot changed. Check the CLI, policy, patch and workspace.'})
        result.issues.push('Live AISOC scan could not be verified.')
      }
    }
    result.policyHash=createHash('sha256').update(JSON.stringify([policy,evidence])).digest('hex')
    result.checks.push(...evaluatePolicy(result,policy,evidence))
  }
  return redact(result)
}
