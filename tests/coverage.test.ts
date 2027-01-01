import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdirSync,mkdtempSync,realpathSync,rmSync,utimesSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,join} from 'node:path'
import {changedCoverage} from '../src/coverage.ts'

const diff=(path:string,...body:string[])=>['diff --git a/'+path+' b/'+path,'--- a/'+path,'+++ b/'+path,...body,''].join('\n')
const da=(path:string,...hits:[number,number][])=>['SF:'+path,...hits.map(h=>'DA:'+h.join(',')),'end_of_record',''].join('\n')

function setup(t,...paths:string[]){
  const dir=realpathSync.native(mkdtempSync(join(tmpdir(),'orchestra-coverage-')))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const project=join(dir,'project')
  for(const path of paths){
    mkdirSync(dirname(join(project,path)),{recursive:true})
    writeFileSync(join(project,path),'x\n')
  }
  const run=(patch:string,lcov:string)=>{
    const file=join(dir,'lcov.info')
    writeFileSync(file,lcov)
    utimesSync(file,new Date(),new Date(Date.now()+60000))
    return changedCoverage(project,patch,file)
  }
  return Object.assign(run,{project})
}

test('counts only added executable lines and leaves test files out',t=>{
  const run=setup(t,'src/a.js','test/a.test.js')
  const patch=diff('src/a.js','@@ -1,3 +1,4 @@',' one','-two','+two','+  // note','+three',' four','@@ -9 +10 @@','-ten','+ten')+
    diff('test/a.test.js','@@ -0,0 +1 @@','+check')+diff('README.md','@@ -0,0 +1 @@','+words')
  const lcov=da('src/a.js',[1,1],[2,0],[3,1],[4,0],[10,0])+da('src/a.js',[2,3])
  assert.deepEqual(run(patch,lcov),{coverage:{covered:1,total:3},problems:[],excluded:['test/a.test.js']})
})

test('stays unverified when a changed code file is missing or binary',t=>{
  const run=setup(t,'a.js','b.js')
  const added=(path:string)=>diff(path,'@@ -0,0 +1 @@','+x')
  const missing=run(added('a.js')+added('b.js'),da('a.js',[1,1]))
  assert.equal(missing.coverage,undefined)
  assert.match(missing.problems[0],/b\.js is not in/)
  const binary=run(added('a.js')+'diff --git a/b.js b/b.js\nBinary files a/b.js and b/b.js differ\n',da('a.js',[1,1]))
  assert.equal(binary.coverage,undefined)
  assert.equal(run(diff('README.md','@@ -0,0 +1 @@','+words'),da('a.js',[1,1])).coverage,undefined)
})

test('rejects a coverage file older than the change',t=>{
  const run=setup(t,'a.js')
  utimesSync(join(run.project,'a.js'),new Date(),new Date(Date.now()+120000))
  assert.match(run(diff('a.js','@@ -0,0 +1 @@','+x'),da('a.js',[1,1])).problems[0],/changed after/)
})
