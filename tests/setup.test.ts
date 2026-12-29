import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,readFileSync,writeFileSync,existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
const cli=(home:string,...args:string[])=>spawnSync(process.execPath,['src/cli.ts',...args],{
  encoding:'utf8',env:{...process.env,HOME:home,USERPROFILE:home}
})
test('CLI shows the packaged version and help',()=>{
 for(const option of ['-v','--version'])assert.equal(cli(tmpdir(),option).stdout.trim(),JSON.parse(readFileSync('package.json','utf8')).version)
 assert.match(cli(tmpdir(),'-h').stdout,/policy validate/)
})
test('init creates a private user policy, validates it and refuses to overwrite',t=>{
 const home=mkdtempSync(join(tmpdir(),'setup-'))
 t.after(()=>rmSync(home,{recursive:true,force:true}))
 const path=join(home,'.orchestra-review','policy.json')
 assert.equal(cli(home,'policy','validate').status,1)
 assert.equal(existsSync(path),false)
 assert.equal(cli(home,'init').status,0)
 assert.equal(cli(home,'policy','validate').status,0)
 assert.equal(JSON.parse(readFileSync(path,'utf8')).requireAISOC,true)
 writeFileSync(path,'{}')
 assert.equal(cli(home,'init').status,1)
 assert.equal(readFileSync(path,'utf8'),'{}')
 assert.equal(cli(home,'policy','validate').status,1)
})
test('explicit policy works and ambiguous arguments create nothing',t=>{
 const home=mkdtempSync(join(tmpdir(),'setup-'))
 t.after(()=>rmSync(home,{recursive:true,force:true}))
 const path=join(home,'my policy.json')
 assert.equal(cli(home,'init','--demo','--policy',path).status,1)
 assert.equal(existsSync(path),false)
 assert.equal(cli(home,'init','--policy',path).status,0)
 assert.equal(cli(home,'policy','validate','--policy',path).status,0)
 assert.equal(existsSync(join(home,'.orchestra-review')),false)
})
