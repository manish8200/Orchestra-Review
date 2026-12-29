import {test} from 'node:test'
import assert from 'node:assert/strict'
import {copyFileSync,mkdtempSync,mkdirSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {delimiter,join,resolve} from 'node:path'
import {spawnSync} from 'node:child_process'
import {findPython} from '../src/correct.ts'

const name=process.platform==='win32'?'python.exe':'python3'
function setup(t){
  const base=realpathSync(mkdtempSync(join(tmpdir(),'correct-')))
  t.after(()=>rmSync(base,{recursive:true,force:true}))
  const project=join(base,'repo'), trusted=join(base,'bin')
  mkdirSync(join(project,'tools'),{recursive:true})
  mkdirSync(trusted)
  return {base,project,trusted}
}
const correct=(cwd,args,env=process.env)=>spawnSync(process.execPath,[resolve('src/cli.ts'),'correct',...args],{cwd,env,encoding:'utf8'})
test('Python is never taken from the project or a relative PATH entry',t=>{
  const {project,trusted}=setup(t)
  for(const dir of [project,join(project,'tools'),trusted])writeFileSync(join(dir,name),'')
  const path=['.','',project,join(project,'tools'),trusted].join(delimiter)
  assert.equal(findPython([project],path),join(trusted,name))
  assert.equal(findPython([project],[project,'.'].join(delimiter)),undefined)
})
test('a program planted in the project does not run',{skip:process.platform!=='win32'},t=>{
  const {project}=setup(t)
  copyFileSync(process.execPath,join(project,name))
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^nodefaultcurrentdirectoryinexepath$/i.test(k)))
  const p=correct(project,['--help'],env)
  assert.equal(p.status,0,p.stderr)
  assert.match(p.stdout,/usage: remediate\.py/)
})
test('an unknown library is refused before it is loaded',t=>{
  const {base,project}=setup(t)
  const library=join(base,'orchestra_lib.py')
  writeFileSync(library,'print("loaded")\n')
  const p=correct(project,['--project',project,'--workflow','wf','--task','build','--operation','op','--library',library])
  assert.equal(p.status,1)
  assert.match(p.stderr,/Correction stopped/)
  assert.ok(!p.stdout.includes('loaded'))
})
const library=process.env.ORCHESTRA_TEST_LIBRARY
test('previews, queues once and refuses open HIGH findings with the pinned library',{skip:!library},t=>{
  const run=(severity)=>{
    const {project}=setup(t)
    const p=spawnSync(findPython([])!,[resolve('tests/fixtures/failed_run.py'),library!,project,severity],{encoding:'utf8'})
    assert.equal(p.status,0,p.stderr)
    const {workflow,operation}=JSON.parse(p.stdout)
    const state=()=>JSON.parse(readFileSync(join(project,'.orchestra','state',workflow,'state.json'),'utf8'))
    const args=['--project',project,'--workflow',workflow,'--task','build','--operation',operation,'--library',resolve(library!)]
    return {state,go:(...extra)=>correct(project,[...args,...extra])}
  }
  const ok=run('none')
  const preview=ok.go()
  assert.equal(preview.status,0,preview.stderr)
  assert.equal(JSON.parse(preview.stdout).status,'preview')
  assert.equal(Object.keys(ok.state().tasks).length,3)
  const queued=JSON.parse(ok.go('--enqueue').stdout)
  assert.deepEqual([queued.status,queued.allowed_paths,queued.executionAuthorized],['queued',['calc.py'],false])
  assert.equal(ok.state().tasks[queued.task].status,'pending')
  assert.equal(ok.go('--enqueue').status,1)
  const blocked=run('HIGH')
  assert.equal(blocked.go('--enqueue').status,1)
  assert.equal(Object.keys(blocked.state().tasks).length,3)
})
