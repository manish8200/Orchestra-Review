import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,realpathSync,rmSync,writeFileSync,symlinkSync,mkdirSync,copyFileSync,appendFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,join} from 'node:path'
import {decisionMetadata,scan} from '../src/scan.ts'
import {snapshot} from '../src/snapshot.ts'
import {review} from '../src/review.ts'
import {attachPatch} from '../src/patch.ts'

const result={action:'allow',riskScore:0,riskLevel:'NONE',destination:'external',detections:[],policyVersion:'abcdef123456'}
test('AISOC output is reduced to safe metadata and checked against exit status',()=>{
  const metadata=decisionMetadata(JSON.stringify({...result,sanitizedContent:'secret',detections:[{severity:'LOW',evidence:'secret'}]}),0)
  assert.ok(!JSON.stringify(metadata).includes('secret'))
  for(const code of [null,1,2,3,4])assert.throws(()=>decisionMetadata(JSON.stringify(result),code))
  for(const bad of [{action:'unknown'},{detections:[{}]},{destination:'local'},{riskScore:-1},{riskLevel:'unknown'},{policyVersion:''}])
    assert.throws(()=>decisionMetadata(JSON.stringify({...result,...bad}),0))
})
async function setup(t){
  const root=realpathSync.native(mkdtempSync(join(tmpdir(),'orchestra-scan-')))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  writeFileSync(join(root,'a.txt'),'sample text ok')
  const r=review({workflow_id:'run',requirement:'demo',tasks:{},snapshots:{validated:await snapshot(root)},gates:{snapshot:{passed:true}}},[])
  r.source='orchestra'
  attachPatch(r,'diff --git a/a.txt b/a.txt\n+sample text ok')
  return {r,root}
}
test('rejects arbitrary executables without echoing child output or private paths',async t=>{
  const {r,root}=await setup(t)
  for(const path of ['relative.mjs',process.execPath,join(root,'a.txt')])
    await assert.rejects(scan(r,root,path),/Live AISOC scan unavailable\. Give --aisoc-cli/)
})
const cli=process.env.ORCHESTRA_TEST_AISOC
test('live scan accepts forward slashes in the AISOC path',{skip:!cli},async t=>{
  const {r,root}=await setup(t)
  const out=await scan(r,root,cli.replaceAll('\\','/'))
  assert.equal(out.scans[0].decision.action,'allow')
  writeFileSync(join(root,'a.txt'),'changed')
  await assert.rejects(scan(r,root,cli),/Check the validated snapshot/)
})
test('live pinned AISOC CLI integration, stale snapshots and symlinks',{skip:!cli},async t=>{
  const {r,root}=await setup(t)
  const out=await scan(r,root,cli)
  assert.equal(out.scans[0].decision.action,'allow')
  assert.equal(out.scans[0].path,'a.txt')
  const copy=realpathSync.native(mkdtempSync(join(tmpdir(),'orchestra-aisoc-')))
  t.after(()=>rmSync(copy,{recursive:true,force:true}))
  const dist=join(copy,'dist')
  mkdirSync(dist)
  for(const name of ['aisoc.mjs','cli.mjs'])copyFileSync(join(dirname(cli),name),join(dist,name))
  assert.equal((await scan(r,root,join(dist,'aisoc.mjs'))).scans[0].decision.action,'allow')
  appendFileSync(join(dist,'cli.mjs'),'\n')
  await assert.rejects(scan(r,root,join(dist,'aisoc.mjs')),/Give --aisoc-cli/)
  writeFileSync(join(root,'a.txt'),'changed')
  await assert.rejects(scan(r,root,cli))
  symlinkSync(join(root,'a.txt'),join(root,'link.txt'))
  await assert.rejects(scan(r,root,cli))
})
