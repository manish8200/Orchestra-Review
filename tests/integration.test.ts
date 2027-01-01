import {test} from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
import {JSDOM} from 'jsdom'
import {serve,portable} from '../src/server.ts'
import {compare,snapshot} from '../src/snapshot.ts'

const cli=(...args:string[])=>execFileSync(process.execPath,['src/cli.ts',...args],{encoding:'utf8'}).trim()
const report=JSON.parse(cli('report','--demo'))
test('CLI round trip preserves evidence gaps',t=>{
 const dir=mkdtempSync(join(tmpdir(),'or-test-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 const db=join(dir,'r.sqlite')
 const hash=cli('import','--demo','--db',db)
 assert.deepEqual(JSON.parse(cli('report','--db',db,'--hash',hash)),report)
 assert.deepEqual(report.requirements.map(q=>q.status),['verified','verified','failed','verified','unverified'])
})
test('local server only serves fixed read-only routes to same origin',async t=>{
 const server=serve(report)
 t.after(()=>server.close())
 await once(server,'listening')
 const url='http://127.0.0.1:'+server.address().port
 assert.deepEqual(await (await fetch(url+'/api/review')).json(),report)
 assert.equal((await fetch(url+'/api/review',{headers:{origin:'https://other.example'}})).status,403)
 assert.equal((await fetch(url+'/api/review',{method:'POST'})).status,404)
 assert.equal((await fetch(url+'/state.json')).status,404)
 for(const route of ['/','/app.js','/style.css']) assert.equal((await fetch(url+route)).status,200)
})
test('offline HTML navigation, search, drilldown and untrusted titles',()=>{
 const title='</script><script>throw Error(1)</script>'
 const dom=new JSDOM(portable({...report,title}),{runScripts:'dangerously',beforeParse(w){
  w.HTMLElement.prototype.scrollIntoView=()=>{}
  w.HTMLDialogElement.prototype.showModal=function(){this.open=true}
 }})
 const d=dom.window.document
 assert.equal(d.querySelector('h1').textContent,title)
 const tab=name=>[...d.querySelectorAll('nav button')].find(b=>b.textContent===name).click()
 for(const name of ['Agents','Timeline','Changes','Requirements']){tab(name);assert.ok(d.querySelector('#view .row'))}
 const input=d.querySelector('input')
 input.value='legacy'
 input.dispatchEvent(new dom.window.Event('input'))
 assert.equal(d.querySelectorAll('#view .row').length,1)
 d.querySelector('#view .row').click()
 assert.match(d.querySelector('dialog').textContent,/legacy.test.js/)
 dom.window.close()
})
test('workspace changes invalidate passing evidence',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'or-snap-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 const r=structuredClone(report)
 r.snapshot=await snapshot(dir)
 writeFileSync(join(dir,'a.ts'),'changed')
 await compare(r,dir)
 assert.equal(r.requirements[0].status,'stale')
 assert.equal(r.requirements[2].status,'failed')
})
import {attachPatch} from '../src/patch.ts'
test('patch comparison identifies omissions without executing or interpreting content',()=>{
 const r=structuredClone(report)
 attachPatch(r,'diff --git a/new path b/new path\n+example\ndiff --git a/src/logger.ts b/src/logger.ts\n+line')
 assert.equal(r.patch[0].reported,false)
 assert.equal(r.patch[1].reported,true)
 assert.ok(r.issues.some(i=>i.includes('new path')))
 assert.throws(()=>attachPatch(r,'diff --git a/old b/new'))
})
test('findings, paired diff views and review history render from a saved report',()=>{
 const reportData=structuredClone(report)
 attachPatch(reportData,'diff --git a/src/logger.ts b/src/logger.ts\n@@ -1 +1 @@\n-old()\n+updated()')
 reportData.history=[{time:'2026-12-29',workflow:'run-one',flags:['tests'],decisions:[],hash:'123',verified:1,total:2,retries:1,failures:0,durationSeconds:10,snapshot:'abc123',blockers:2}]
 const dom=new JSDOM(portable(reportData),{runScripts:'dangerously',beforeParse(w){
  w.HTMLElement.prototype.scrollIntoView=()=>{}
  w.HTMLDialogElement.prototype.showModal=function(){this.open=true}
 }})
 const d=dom.window.document
 const tab=name=>[...d.querySelectorAll('nav button')].find(b=>b.textContent===name).click()
 tab('Findings')
 d.querySelector('#view .row').click()
 assert.match(d.querySelector('#details').textContent,/Shared file/)
 tab('History')
 assert.match(d.querySelector('#view').textContent,/run-one/)
 assert.match(d.querySelector('#view').textContent,/2 blockers.*Snapshot abc123/)
 tab('Changes')
 ;[...d.querySelectorAll('#view .row')].find(b=>b.textContent.includes('logger.ts')).click()
 const panes=d.querySelectorAll('.split pre')
 assert.match(panes[0].textContent,/old\(/)
 assert.doesNotMatch(panes[0].textContent,/updated/)
 assert.match(panes[1].textContent,/updated/)
 dom.window.close()
})
test('offline and loopback dashboards render useful HTML without scripts',async t=>{
 const server=serve(report)
 t.after(()=>server.close())
 await once(server,'listening')
 const response=await fetch('http://127.0.0.1:'+server.address().port+'/')
 for(const html of [portable(report),await response.text()]){
   const dom=new JSDOM(html)
   const root=dom.window.document.querySelector('#fallback')
   assert.equal(root.querySelector('h1').textContent,report.title)
   assert.match(root.textContent,/3 of 5 requirements verified/)
   assert.match(root.textContent,/Read legacy plaintext records/)
   assert.doesNotMatch(html,/Loading review…/)
   dom.window.close()
 }
})
test('dashboard navigation works without scrollIntoView or showModal',()=>{
 const dom=new JSDOM(portable(report),{runScripts:'dangerously'})
 const d=dom.window.document
 assert.equal(d.querySelector('#fallback'),null)
 assert.equal(d.querySelector('main').hidden,false)
 d.querySelector('#view button.row').click()
 assert.ok(d.querySelector('dialog').open)
 d.querySelector('dialog form button').click()
 assert.equal(d.querySelector('dialog').open,false)
 dom.window.close()
})
test('served UI loads with embedded data when the review API is unavailable',async t=>{
 const server=serve(report)
 t.after(()=>server.close())
 await once(server,'listening')
 const url='http://127.0.0.1:'+server.address().port
 const dom=await JSDOM.fromURL(url,{resources:'usable',runScripts:'dangerously'})
 t.after(()=>dom.window.close())
 if(dom.window.document.readyState!=='complete')await once(dom.window,'load')
 assert.equal(dom.window.document.querySelector('main').hidden,false)
 assert.equal(dom.window.document.querySelectorAll('nav button').length,7)
 assert.equal(dom.window.document.querySelector('h1').textContent,report.title)
})
