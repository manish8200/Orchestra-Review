import {test} from 'node:test'
import assert from 'node:assert/strict'
import {evaluatePolicy} from '../src/policy.ts'
import {review} from '../src/review.ts'

const policy={version:1,requiredChecks:['build'],minimumChangedLineCoverage:80,requireAISOC:true}
function make(){
  const r=review({workflow_id:'run',requirement:'Add a test',tasks:{},snapshots:{validated:'snap'},
    gates:{snapshot:{passed:true},build:{passed:true}}},[])
  r.requirements.push({id:'R1',text:'Add a test',status:'verified',tasks:['e'],evidence:['passed'],reason:'ok'})
  r.patch=[{path:'a.ts',diff:'diff --git a/a.ts b/a.ts\n+hello',reported:true}]
  return r
}
const decision={action:'allow',destination:'external',riskLevel:'NONE',policyVersion:'v1',detections:[],sanitizedContent:'do not store'}
const input={workflowId:'run',snapshot:'snap',coverage:{covered:4,total:5},scans:[{path:'a.ts',decision}]}
const status=(args:unknown,rule='AISOC',r=make())=>evaluatePolicy(r,policy,args).find(c=>c.name==='Policy / '+rule)?.status
test('all mandatory checks pass with complete evidence and never include scanned content',()=>{
  const checks=evaluatePolicy(make(),policy,input)
  assert.equal(checks.length,5)
  assert.ok(checks.every(c=>c.status==='verified'))
  assert.ok(!JSON.stringify(checks).includes('do not store'))
})
test('missing, duplicate, unverified gates or missing requirements cannot pass',()=>{
  const r=make()
  r.checks.push({...r.checks[1]})
  assert.equal(status(input,'build',r),'unverified')
  r.checks.pop()
  r.checks[1].status='failed'
  assert.equal(status(input,'build',r),'failed')
  r.checks=[];r.requirements=[]
  assert.ok(evaluatePolicy(r,policy).every(c=>c.status==='unverified'))
})
test('changed line coverage rejects missing and malformed counts',()=>{
  for(const coverage of [{covered:0,total:0},null,{covered:11,total:10},{covered:'4',total:5}])
    assert.equal(status({...input,coverage},'Changed line coverage'),'unverified')
  assert.equal(status({...input,coverage:{covered:799,total:1000}},'Changed line coverage'),'failed')
})
test('an unexpired exception covers a measured shortfall for one workflow only',()=>{
  const low={...input,coverage:{covered:1,total:5}}
  const check=(exception:Record<string,string>,evidence:unknown=low)=>evaluatePolicy(make(),{...policy,coverageExceptions:[exception]},evidence)
    .find(c=>c.name==='Policy / Changed line coverage')!
  const ok={workflowId:'run',reason:'generated client',expires:'2999-01-01T00:00:00Z'}
  assert.equal(check(ok).status,'verified')
  assert.match(check(ok).detail,/1 of 5 .*Excepted until 2999.*generated client/)
  assert.equal(check({...ok,expires:'2000-01-01T00:00:00Z'}).status,'failed')
  assert.equal(check({...ok,workflowId:'other'}).status,'failed')
  assert.equal(check(ok,{...input,coverage:undefined}).status,'unverified')
  for(const bad of [{...ok,expires:'2999-01-01'},{...ok,reason:''},{...ok,rule:'aisoc'}])assert.throws(()=>check(bad))
})
test('snapshot drift or wrong workflow prevents use of the evidence',()=>{
  assert.equal(status({...input,snapshot:'wrong'}),'stale')
  assert.equal(status({...input,workflowId:'other'},'Changed line coverage'),'stale')
  const r=make()
  r.checks.push({name:'Local workspace',status:'stale',detail:'changed'})
  assert.equal(status(input,'AISOC',r),'stale')
})
test('AISOC disallows blocked or redacted content and flags approval or threshold violations',()=>{
  const run=(overrides:object)=>status({...input,scans:[{path:'a.ts',decision:{...decision,...overrides}}]})
  for(const action of ['block','redact'])assert.equal(run({action}),'failed')
  assert.equal(run({action:'require_approval'}),'review')
  assert.equal(run({riskLevel:'HIGH'}),'failed')
  assert.equal(run({detections:[{severity:'HIGH'}]}),'failed')
  for(const bad of [{destination:'local'},{action:'pass'},{detections:[{severity:'other'}]}])
    assert.equal(run(bad),'unverified')
})
test('AISOC requires one decision per applicable path and respects pinned policy version',()=>{
  assert.equal(status(undefined),'unverified')
  assert.equal(status({...input,scans:[...input.scans,...input.scans]}),'unverified')
  assert.equal(status({...input,scans:[{path:'x',decision}]}),'unverified')
  assert.equal(evaluatePolicy(make(),{...policy,aisocPolicyVersion:'old'},input).at(-1)?.status,'stale')
  const r=make()
  r.patch!.push({path:'old',diff:'diff --git a/old b/old\ndeleted file mode 100644\n',reported:true})
  assert.equal(status(input,'AISOC',r),'verified')
  delete r.patch
  assert.equal(status(input,'AISOC',r),'unverified')
})
test('reject invalid policy keys, boolean coercion and malformed thresholds',()=>{
  for(const fields of [{ignored:true},{requireAISOC:'false'},{blockAt:'urgent'},{minimumChangedLineCoverage:101},{requiredChecks:[]}])
    assert.throws(()=>evaluatePolicy(make(),{...policy,...fields}))
})
test('path matching rejects traversal, excluded directories and misleading diff headers',()=>{
  for(const path of ['../a.ts','.git/key','node_modules/mod/index.js','a.ts\\b','/abs','other']){
    const r=make()
    r.patch![0].path=path
    if(path!=='other')r.patch![0].diff='diff --git a/'+path+' b/'+path+'\n+line'
    assert.equal(status({...input,scans:[{path,decision}]},'AISOC',r),'unverified')
  }
})
