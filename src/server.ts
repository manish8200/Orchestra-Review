import {createServer} from 'node:http'
import {readFileSync} from 'node:fs'
import type { Review } from './types.ts'
const asset=(name:string)=>readFileSync(new URL('../public/'+name,import.meta.url),'utf8')

export function portable(report:Review) {
  const data=JSON.stringify(report).replaceAll('<','\\u003c')
  const js=asset('app.js').split("fetch('/api/review'")[0]+'\nrender('+data+');'
  return asset('index.html')
    .replace('<link rel="stylesheet" href="/style.css">',()=>'<style>'+asset('style.css')+'</style>')
    .replace('<script defer src="/app.js"></script>','')
    .replace('</body>',()=>'<script>'+js+'</script></body>')
}

export function serve(report:Review,port=0){
  const routes = new Map([
    ['/', ['text/html', asset('index.html')]],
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
