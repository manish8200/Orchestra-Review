import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync,spawn,spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {once} from 'node:events'
import {existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,realpathSync,rmSync,utimesSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {snapshot} from '../src/snapshot.ts'

const cli=join(import.meta.dirname,'..','src','cli.ts')
const criterion='add returns the sum'

async function setup(t,state:Record<string,unknown>={}){
  const dir=realpathSync.native(mkdtempSync(join(tmpdir(),'orchestra-collect-')))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const project=join(dir,'project'),home=join(dir,'home')
  mkdirSync(project);mkdirSync(home)
  const git=(...args:string[])=>execFileSync('git',['-c','user.name=t','-c','user.email=t@example.invalid','-c','core.autocrlf=false',...args],
    {cwd:project,encoding:'utf8',env:{...process.env,GIT_COMMITTER_DATE:'2026-01-01T00:00:00Z'}})
  const write=(path:string,body:string)=>writeFileSync(join(project,path),body)
  write('.gitignore','.orchestra/\n');write('add.js','export const add=(a,b)=>0\n');write('old.js','gone\n')
  git('init','-q');git('add','.');git('commit','-qm','start')
  write('add.js','export const add=(a,b)=>a+b\n');write('new file.js','export {}\n');rmSync(join(project,'old.js'));write('notes.txt','mine\n')
  const run=join(project,'.orchestra','state','wf-2')
  mkdirSync(run,{recursive:true})
  const evidence=[{kind:'test',command:'npm test',exit_code:0,task:'run',operation_id:'op1'}]
  writeFileSync(join(run,'state.json'),JSON.stringify({
    workflow_id:'wf-2',requirement:'add numbers',state:'COMPLETED',verdict:'SUCCESS',created:'2026-06-01T00:00:00+00:00',
    baseline_changes:{'notes.txt':createHash('sha256').update('mine\n').digest('hex')},
    acceptance_criteria:[criterion],acceptance_met:[criterion],
    gates:{snapshot:{passed:true}},snapshots:{validated:await snapshot(project)},evidence,
    tasks:{
      dev:{role:'developer',status:'done',attempts:1,objective:'add',result:{files_affected:['add.js','new file.js','old.js']}},
      run:{role:'executor',status:'done',attempts:1,objective:'test',operation_id:'op1',
        result:{task_id:'run',agent:'orchestra-executor',status:'success',evidence,blocking_issues:[]}}
    },...state
  }))
  writeFileSync(join(home,'policy.json'),JSON.stringify({version:1,requiredChecks:['snapshot'],requireAISOC:false}))
  const review=(...args:string[])=>spawnSync(process.execPath,[cli,'review',...args],
    {cwd:project,encoding:'utf8',input:'',env:{...process.env,ORCHESTRA_REVIEW_HOME:home}})
  const saved=(name:string)=>{
    const [key]=readdirSync(join(home,'projects'))
    return join(home,'projects',key,'wf-2',name)
  }
  return {dir,project,home,git,write,review,saved}
}

test('builds the patch and links tests for the latest run',async t=>{
  const {dir,project,review,saved}=await setup(t)
  writeFileSync(join(dir,'links.json'),JSON.stringify({[criterion]:'adds two numbers'}))
  const before=await snapshot(project)
  const r=review('--links',join(dir,'links.json'))
  assert.match(r.stderr,/Left out, unchanged since before the run: notes\.txt/)
  const patch=readFileSync(saved('changes.patch'),'utf8')
  for(const path of ['add.js','new file.js','old.js'])assert.ok(patch.includes('diff --git a/'+path+' b/'+path),path)
  assert.ok(!patch.includes('notes.txt'))
  assert.equal(JSON.parse(readFileSync(saved('proof.json'),'utf8')).links[0].operation,'op1')
  assert.doesNotMatch(r.stdout,/Requirement evidence incomplete|diff path|absent from supplied diff/)
  assert.equal(r.status,2)
  assert.equal(await snapshot(project),before)
})

test('leaves a requirement unproven until a test is named',async t=>{
  const {review,saved}=await setup(t)
  const r=review()
  assert.match(r.stdout,/Requirement evidence incomplete/)
  assert.ok(!existsSync(saved('proof.json')))
})

test('keeps a file that changed again after the run started',async t=>{
  const {write,review,saved}=await setup(t)
  write('notes.txt','edited during the run\n')
  review()
  assert.ok(readFileSync(saved('changes.patch'),'utf8').includes('b/notes.txt'))
})

test('asks for the starting commit when commits were made during the run',async t=>{
  const {review,saved}=await setup(t,{created:'2025-01-01T00:00:00+00:00'})
  const r=review()
  assert.equal(r.status,1)
  assert.match(r.stderr,/Pass --base/)
  assert.equal(review('--base','HEAD').status,2)
  assert.ok(existsSync(saved('changes.patch')))
})

test('stops at an unfinished latest run',async t=>{
  const {review}=await setup(t,{state:'VALIDATING'})
  const r=review()
  assert.equal(r.status,1)
  assert.match(r.stderr,/not finished/)
})

test('runs nothing configured in the project and refuses hidden changes',async t=>{
  const {dir,git,write,review}=await setup(t)
  const marker=join(dir,'ran')
  const program=JSON.stringify(process.execPath.replaceAll('\\','/'))+' -e "require(\'fs\').writeFileSync(\''+marker.replaceAll('\\','/')+'\',\'x\')"'
  git('config','diff.external',program);git('config','core.fsmonitor',program)
  assert.equal(review().status,2)
  assert.ok(!existsSync(marker))
  git('config','filter.x.clean',program);write('.gitattributes','*.js filter=x\n')
  assert.match(review().stderr,/filter\.x\.clean/)
  assert.ok(!existsSync(marker))
  git('config','--unset','filter.x.clean');git('config','--unset','diff.external');git('config','--unset','core.fsmonitor')
  git('update-index','--assume-unchanged','add.js')
  assert.match(review().stderr,/ignore changes/)
})

test('calculates changed line coverage from an lcov file kept outside the project',async t=>{
  const {dir,home,project,review,saved}=await setup(t)
  writeFileSync(join(home,'policy.json'),JSON.stringify({version:1,requiredChecks:['snapshot'],requireAISOC:false,minimumChangedLineCoverage:50}))
  const lcov=join(dir,'lcov.info')
  writeFileSync(lcov,'SF:add.js\nDA:1,2\nend_of_record\nSF:'+join(project,'new file.js')+'\nDA:1,0\nend_of_record\n')
  utimesSync(lcov,new Date(),new Date(Date.now()+60000))
  writeFileSync(join(dir,'links.json'),JSON.stringify({[criterion]:'adds two numbers'}))
  const r=review('--links',join(dir,'links.json'),'--lcov',lcov)
  assert.match(r.stderr,/Coverage: 1 of 2 changed lines/)
  assert.doesNotMatch(r.stdout,/Changed line coverage/)
  assert.deepEqual(JSON.parse(readFileSync(saved('coverage.json'),'utf8')).coverage,{covered:1,total:2})
  writeFileSync(join(home,'policy.json'),JSON.stringify({version:1,requiredChecks:['snapshot'],requireAISOC:false,minimumChangedLineCoverage:80}))
  assert.match(review('--links',join(dir,'links.json'),'--lcov',lcov).stdout,/Changed line coverage/)
  writeFileSync(join(project,'lcov.info'),'')
  assert.match(review('--lcov',join(project,'lcov.info')).stderr,/outside the project/)
})

test('explains a missing policy',async t=>{
  const {home,review}=await setup(t)
  rmSync(join(home,'policy.json'))
  assert.match(review().stderr,/orchestra-review init/)
})

test('asks a person for the test name, remembers it and serves the dashboard',async t=>{
  const {dir,project,home,saved}=await setup(t)
  const tty=join(dir,'tty.mjs')
  writeFileSync(tty,'process.stdin.isTTY=process.stderr.isTTY=process.stdout.isTTY=true\n')
  const child=spawn(process.execPath,['--import',pathToFileURL(tty).href,cli,'review'],
    {cwd:project,env:{...process.env,ORCHESTRA_REVIEW_HOME:home}})
  const stopped=once(child,'exit')
  let errors='',output='',answered=false
  try{
    const url=await new Promise<string>((done,fail)=>{
      child.stderr.on('data',d=>{
        errors+=d
        if(!answered&&errors.includes('Name of the test')){answered=true;child.stdin.write('adds two numbers\n')}
      })
      child.stdout.on('data',d=>{output+=d;const m=/http:\S+/.exec(output);if(m)done(m[0])})
      child.on('exit',()=>fail(Error('exited early '+errors+output)))
    })
    assert.match(errors,/Requirement: add returns the sum/)
    const shown=await (await fetch(new URL('/api/review',url))).json()
    assert.deepEqual(shown.history.map(h=>h.workflow),['wf-2'])
  }finally{
    child.kill()
    await stopped
  }
  assert.equal(JSON.parse(readFileSync(saved('links.json'),'utf8'))[criterion].test,'adds two numbers')
})
