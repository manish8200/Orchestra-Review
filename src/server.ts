import {createServer} from 'node:http'
import {readFileSync} from 'node:fs'
import type { Review } from './types.ts'
const asset=(name:string)=>readFileSync(new URL('../public/'+name,import.meta.url),'utf8')

function page(r:Review){
  const esc=(value:string)=>value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  const panel=(name:string,body:string)=>'<section class="panel"><h2>'+name+'</h2>'+body+'</section>'
  const row=(label:string,status:string,detail:string)=>{
    const tone=['verified','done'].includes(status)?'good':['failed','high'].includes(status)?'bad':'warn'
    return '<div class="row"><div class="grow"><strong>'+esc(label)+'</strong><p>'+esc(detail)+'</p></div><span class="badge '+tone+'">'+esc(status)+'</span></div>'
  }
  const count=r.requirements.filter(q=>q.status==='verified').length
  const fallback='<article id="fallback" class="container"><p class="identity">'+esc(r.id)+' · '+esc(r.source||'review')+'</p><h1>'+esc(r.title)+'</h1>'+
    '<p>'+count+' of '+r.requirements.length+' requirements verified · '+r.tasks.length+' tasks · '+r.events.length+' events</p>'+
    '<div class="columns"><div class="stack">'+
    panel('Requirements',r.requirements.slice(0,100).map(q=>row(q.text,q.status,q.reason)).join('')||'<p class="empty">No requirements recorded.</p>')+
    panel('Agent tasks',r.tasks.slice(0,100).map(t=>row(t.role,t.status,t.objective)).join(''))+
    '</div><div class="stack">'+panel('Quality checks',r.checks.slice(0,100).map(c=>row(c.name,c.status,c.detail)).join(''))+
    panel('Findings',(r.findings??[]).filter(f=>f.severity!=='low').slice(0,100).map(f=>row(f.title,f.severity,f.detail)).join('')||'<p class="empty">No priority findings recorded.</p>')+
    '</div></div><p>Summary view shows up to 100 entries per section. Open the full dashboard in a browser with JavaScript enabled for search and details.</p></article>'
  const data=JSON.stringify(r).replaceAll('<','\\u003c')
  return asset('index.html').replace('</main>',()=>'</main><script id="review-data" type="application/json">'+data+'</script>').replace(/<p id="startup"[^>]*>[^<]*<\/p>/,()=>fallback)
}

export function portable(report:Review) {
  const js=asset('app.js')
  return page(report)
    .replace('<link rel="stylesheet" href="/style.css">',()=>'<style>'+asset('style.css')+'</style>')
    .replace('<script defer src="/app.js"></script>','')
    .replace('</body>',()=>'<script>'+js+'</script></body>')
}

export function serve(report:Review,port=0){
  const routes = new Map([
    ['/', ['text/html', page(report)]],
    ['/app.js',['text/javascript',asset('app.js')]],
    ['/style.css',['text/css',asset('style.css')]],
    ['/api/review',['application/json',JSON.stringify(report)]]
  ])
  const server=createServer((req,res)=>{
    const address=server.address()
    const host=address && typeof address==='object' ? '127.0.0.1:'+address.port : ''
    const route=routes.get(req.url??'')
    res.setHeader('Cache-Control','no-store')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'")
    if(req.headers.host!==host || (req.headers.origin && req.headers.origin!=='http://'+host)
      || ['cross-site','same-site'].includes(String(req.headers['sec-fetch-site']))){
      res.writeHead(403).end();return
    }
    if(req.method!=='GET' || !route){res.writeHead(404).end();return}
    res.writeHead(200,{'Content-Type':route[0]+'; charset=utf-8'}).end(route[1])
  })
  return server.listen(port,'127.0.0.1')
}
