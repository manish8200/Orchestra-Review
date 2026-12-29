import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import { once } from 'node:events'
import { review } from './review.ts'
import {attachPatch} from "./patch.ts"
import { readPatch, readRun, readProof, save, load, redact } from './storage.ts'
import { compare } from './snapshot.ts'
import { serve, portable } from './server.ts'

async function main(){
  const {values:v,positionals:[cmd,dir,...extra]}=parseArgs({allowPositionals:true,options:{
    demo:{type:'boolean'},patch:{type:'string'},proof:{type:'string'},project:{type:'string'},db:{type:'string'},
    hash:{type:'string'},port:{type:'string'},help:{type:'boolean'}
  }})
  const usage='node src/cli.ts dashboard|report|html|import <workflow-dir> [--proof file] [--project root] [--patch file] [--db file] [--port number]\nUse --demo or --db file --hash digest instead of a workflow directory.'
  if(!cmd||v.help){console.log(usage);return}
  if(!['dashboard','report','html','import'].includes(cmd)||extra.length||
    [dir,v.demo,v.hash].filter(Boolean).length!==1 || (v.hash&&(!v.db||v.proof||v.patch||cmd==='import')) ||
    (cmd==='import'&&!v.db) || (v.demo&&v.proof) || (v.port&&cmd!=='dashboard')) throw Error(usage)
  const example=fileURLToPath(new URL('../examples/',import.meta.url))
  const build=()=>{
    if(v.hash)return load(v.db!,v.hash)
    const {state,events}=readRun(v.demo?example:dir)
    const proof=v.demo?example+'proof.json':v.proof
    const result=review(state,events,proof?readProof(proof):undefined)
    if(v.patch)attachPatch(result,readPatch(v.patch))
    return redact(result)
  }
  const r=build()
  if(v.project) await compare(r,v.project)
  if(cmd==='import'){ console.log(save(v.db!,r)); return }
  if(cmd==='report'){console.log(JSON.stringify(r,null,2));return}
  if(cmd==='html'){console.log(portable(r));return}
  const port=Number(v.port??0)
  if(!Number.isInteger(port)||port<0||port>65535)throw Error('Invalid port')
  const server=serve(r,port)
  await once(server,'listening')
  const addr=server.address()
  if(addr && typeof addr==='object') console.log('Open http://127.0.0.1:'+addr.port+'/  •  Ctrl+C to stop')
}
main().catch(err=>{console.error(redact(String(err.message)));process.exitCode=1})
