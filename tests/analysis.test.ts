import test from 'node:test'
import assert from 'node:assert/strict'
import {analyze} from '../src/analysis.ts'
import {attachPatch} from '../src/patch.ts'
import type {Review} from '../src/types.ts'

function report(files:Record<string,string>) {
  const tasks=Object.keys(files).map((path,i)=>({files:[path],id:'task-'+i,attempts:1,role:'developer',objective:'edit',status:'done'}))
  const r:Review={tasks,id:'wf',version:1,title:'Test',profile:'test',snapshot:'',verdict:'',issues:[],checks:[],events:[],requirements:[],decisions:[]}
  const patch=Object.entries(files).map(([p,body])=>'diff --git a/'+p+' b/'+p+'\n@@ -5,2 +5,2 @@\n'+body+'\n').join('')
  attachPatch(r,patch)
  return r
}
const rules=(r:Review)=>analyze(r).map(f=>f.id.split('-')[0])
test('links possible removed fields to specific new reads and task IDs without source excerpts',()=>{
  const r=report({'api.ts':'- userId: string\n+ id: string','client.ts':'+ return data.userId + "private-string"'})
  const a=analyze(r)
  assert.equal(a[0].severity,'high')
  assert.deepEqual(a[0].tasks,['task-0','task-1'])
  assert.deepEqual(a[0].evidence,['Removed api.ts#L5','Added client.ts#L5'])
  assert.ok(!JSON.stringify(a).includes('private-string'))
  assert.deepEqual(a,analyze(r))
  assert.ok(!rules(report({'api.ts':'- userId: string\n+ userId: number','client.ts':'+ data.userId'})).includes('contract'))
})
test('changed function summaries include names, changed branches and API risk',()=>{
  const r=report({'foo.ts':'-export function oldName() {}\n+export function newName() {\n+ if(x && y || z && flag) return 1\n+}'})
  const summary=analyze(r).find(x=>x.id.startsWith('change-'))!
  assert.match(summary.detail,/oldName → newName.*0 → 4/)
  assert.equal(summary.severity,'medium')
  assert.ok(rules(r).includes('api'))
  assert.ok(rules(r).includes('tests'))
  assert.ok(!rules(report({'foo.ts':'+code','foo.spec.ts':'+test'})).includes('tests'))
})
test('identifies two-way changed imports and repeated additions independently',()=>{
  const same='+export function getLatestData(request) {\n+  return request.getLatestEntityForUser(currentUser)\n+}'
  const r=report({'src/a.ts':"+import {b} from './b'",'src/b.ts':"+import {a} from './a.js'",'src/c.ts':same,'src/d.ts':same})
  assert.ok(rules(r).includes('cycle'))
  assert.ok(rules(r).includes('duplicate'))
})
test('different package majors produce advisory evidence while matching majors do not',()=>{
  const manifest=(version:string)=>' "dependencies": {\n+ "lib": "^'+version+'"\n }'
  const manifests=(version:string)=>report({'package.json':manifest('1.1.0'),'app/package.json':manifest(version)})
  assert.ok(rules(manifests('2.0.0')).includes('versions'))
  assert.ok(!rules(manifests('1.2.1')).includes('versions'))
})
test('task overlap works with no patch, line-level attribution stays unknown',()=>{
  const r=report({'src/a.ts':'+1'})
  delete r.patch
  r.tasks.push({...r.tasks[0],files:['src\\a.ts'],id:'other'})
  assert.deepEqual(rules(r),['shared'])
  assert.deepEqual(analyze(r)[0].tasks,['task-0','other'])
})
test('large or opaque patches explicitly flag incomplete analysis',()=>{
  const r=report({'big.ts':'+'+'x'.repeat(3000)})
  assert.ok(rules(r).includes('limit'))
  r.patch![0].diff='Binary files differ'
  assert.deepEqual(rules(r),['opaque'])
})
test('a field moved between hunks of one file is not a removal',()=>{
  const client='+ data.userId'
  assert.ok(!rules(report({'api.ts':'- userId: string\n@@ -40,0 +39,1 @@\n+ userId: string','client.ts':client})).includes('contract'))
  assert.ok(rules(report({'api.ts':'- userId: string\n@@ -40,0 +39,1 @@\n+ id: string','client.ts':client})).includes('contract'))
})
