import {packageVersion} from './setup.ts'
import {createInterface} from 'node:readline'
import type {Review} from './types.ts'

// One preselected report per process. No file arguments, raw prompts or code.
export async function mcp(report:Review){
  const lines=createInterface({input:process.stdin,crlfDelay:Infinity})
  const tool={name:'review_summary',description:'Get counts for the preselected local review',
    inputSchema:{type:'object',properties:{},additionalProperties:false},annotations:{readOnlyHint:true}}
  const summary={
    tasks:report.tasks.length,failedTasks:report.tasks.filter(t=>t.status==='failed').length,
    requirements:report.requirements.length,verified:report.requirements.filter(r=>r.status==='verified').length,
    missingOrFailedChecks:report.checks.filter(c=>c.status!=='verified').length,
    checks:report.checks.length,issues:report.issues.length,highFindings:report.findings?.filter(f=>f.severity==='high').length??0
  }
  let state='new'
  for await(const line of lines){
    if(line.length>65536){lines.close();break}
    let id:string|number|null=null
    const reply=(result:unknown)=>console.log(JSON.stringify({jsonrpc:'2.0',id,result}))
    const error=(code:number,message:string)=>console.log(JSON.stringify({jsonrpc:'2.0',id,error:{code,message}}))
    let msg
    try{msg=JSON.parse(line)}catch{error(-32700,'Parse error');continue}
    if(msg?.jsonrpc!=='2.0'||typeof msg.method!=='string'){error(-32600,'Invalid request');continue}
    if(msg.id===undefined){
      if(msg.method==='notifications/initialized'&&state==='starting')state='ready'
      continue
    }
    if(!['string','number'].includes(typeof msg.id)){error(-32600,'Invalid ID');continue}
    id=msg.id
    if(msg.method==='ping'){reply({});continue}
    if(msg.method==='initialize'&&state==='new'){
      state='starting'
      reply({protocolVersion:'2025-06-18',capabilities:{tools:{}},serverInfo:{name:'orchestra-review',version:packageVersion()}})
    }else if(state!=='ready')error(-32002,'Initialize first')
    else if(msg.method==='tools/list')reply({tools:[tool]})
    else if(msg.method==='tools/call'){
      const args=msg.params?.arguments??{}
      if(msg.params?.name!==tool.name||typeof args!=='object'||Array.isArray(args)||Object.keys(args).length)
        error(-32602,'Only review_summary without arguments is supported')
      else reply({content:[{type:'text',text:JSON.stringify(summary)}]})
    }else error(-32601,'Unknown method')
  }
}
