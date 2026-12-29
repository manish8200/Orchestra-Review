import { createHash } from 'node:crypto'
import { posix } from 'node:path'
import type { Review } from './types.ts'

export type Finding = {
  id:string
  severity:'high'|'medium'|'low'
  title:string
  detail:string
  paths:string[]
  tasks:string[]
  evidence:string[]
  recommendation:string
}
type Ref = { path:string, line:number }
type Hunk = { context:string, oldLine:number, newLine:number, lines:string[] }
const code = /\.(?:[cm]?[jt]sx?|py|java|kt|go|rs|php|cs|rb)$/i
const tests = /(?:^|\/)(?:__tests__|tests?|specs?)\/|(?:^|\/)(?:test_|spec_)|(?:\.|_)(?:test|spec)\.|(?:Test|Tests)\.(?:java|kt|cs)$/
const routine = /^(?:(?:export|default|async|public|private|static|protected|final|override)\s+)*(?:(?:function|def|func|fn|fun)\s+([\w$]+)\s*\(|(?:const|let|var)\s+([\w$]+)\s*=\s*(?:async\s*)?(?:function\b|[^=]{1,120}=>)|(?:[\w<>[\].?]+\s+)?([\w$]+)\s*\([^)]{0,200}\)\s*(?:\{|:\s*[\w<>]+\s*\{))/
function nameOf(text:string) {
  const m=routine.exec(text.trim())
  const n=m?.[1] || m?.[2] || m?.[3]
  return n && !/^(?:if|while|switch|catch|for|with)$/.test(n) ? n : ''
}
function* hunks(diff:string) {
  let h:Hunk | undefined
  for (const line of diff.split('\n')) {
    const m=/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(line)
    if(m){
      if(h) yield h
      h={oldLine:Number(m[1]),newLine:Number(m[2]),context:m[3].trim().slice(0,300),lines:[]}
    } else if(h && /^[ +\-]/.test(line)) h.lines.push(line)
  }
  if(h) yield h
}
function index<K,V>(map:Map<K,V[]>,key:K,value:V) {
  const values=map.get(key)
  if(values) values.push(value)
  else map.set(key,[value])
}
const location=(r:Ref)=>r.path+'#L'+r.line
const unique=(values:string[])=>[...new Set(values)]
const complexity=(lines:string[])=>lines.reduce((n,line)=>n+(line.match(/\b(?:if|while|case|for|catch|elif)\b|&&|\|\|/g)?.length??0),0)
const moduleName=(path:string)=>path.replace(code,'').replace(/\/index$/,'')
const digest=(input:string)=>createHash('sha256').update(input).digest('hex').slice(0,16)

// Every item describes an observation about the supplied records, never a verdict.
export function analyze(report:Review): Finding[] {
  const findings=new Map<string,Finding>()
  const owners=new Map<string,string[]>()
  for(const task of report.tasks) for(const path of new Set(task.files))
    index(owners,path.replaceAll('\\','/'),task.id)
  let limited=false
  function emit(rule:string,severity:Finding['severity'],title:string,detail:string,paths:string[],evidence:string[],recommendation:string) {
    if(findings.size>=1000 && rule!=='limit'){ limited=true; return }
    paths=unique(paths).slice(0,20)
    evidence=evidence.slice(0,20)
    const tasks=unique(paths.flatMap(path=>owners.get(path)??[])).slice(0,50)
    const id=rule+'-'+digest(JSON.stringify([paths,evidence,detail]))
    findings.set(id,{id,severity,title,detail,paths,tasks,evidence,recommendation})
  }
  for(const [file,ids] of owners) if(new Set(ids).size>1)
    emit('shared','medium','Shared file', 'Multiple tasks reported this path. Line ownership is unknown.',[file],
      ids.map(id=>'Reported by '+id),'Review the final diff together and rerun affected tests.')
  const fields=new Map<string,Ref[]>(), accesses=new Map<string,Ref[]>()
  const versions=new Map<string,(Ref & {version:string})[]>()
  const bodies=new Map<string,Ref[]>()
  const imports=new Map<string,Map<string,Ref>>()
  const edited:string[]=[]
  let changedTest=false
  let count=0
  outer: for(const file of report.patch??[]) {
    const path=file.path, isCode=code.test(path), isTest=tests.test(path)
    const manifest=/(?:^|\/)package\.json$/.test(path)
    let parsed=false
    // Compared once per file, so a field moved between hunks is not a removal.
    const declarations=new Set<string>(), removedFields:[string,Ref][]=[]
    for(const h of hunks(file.diff)) {
      parsed=true
      const plus:string[]=[], minus:string[]=[]
      let old=h.oldLine, current=h.newLine
      let section=''
      for(const raw of h.lines) {
        if(++count>60000) {limited=true; break outer}
        const sign=raw[0], line=raw.slice(1).trim(), ref={path,line:sign==='-'?old:current}
        if(sign!=='-') current++
        if(sign!=='+') old++
        if(line.length>2000){ limited=true; continue }
        if(manifest && sign!=='-') {
          if(/^"(?:dependencies|devDependencies|optionalDependencies|peerDependencies)"\s*:\s*\{/.test(line))section='dependency'
          else if(/^}/.test(line)||/":\s*\{$/.test(line))section=''
          const dep=/^"([@\w./-]+)"\s*:\s*"([~^]?\d+\.\d+\.\d+(?:[-+][^"]*)?)"/.exec(line)
          if(dep && section && sign==='+') {
            index(versions,dep[1],{...ref,version:dep[2]})
            emit('dependency','low','Dependency declaration changed',dep[1]+' '+dep[2],[path],[location(ref)],'Check the lockfile and compatibility with direct consumers.')
          }
        }
        if(sign===' ')continue
        if(sign==='+')plus.push(line)
        else minus.push(line)
        if(!isCode || isTest || /^(?:\/\/|\*|#)/.test(line))continue
        const field=/^(?:readonly\s+)?["']?([A-Za-z_$][\w$]*)["']?\??\s*:/.exec(line)
        if(sign==='-'){
          if(field)removedFields.push([field[1],ref])
          continue
        }
        if(field)declarations.add(field[1])
        for(const m of line.matchAll(/\.([a-zA-Z_$][\w$]*)/g)) index(accesses,m[1],ref)
        const imported=/^(?:import|export)\b.*?['"](\.{1,2}\/[^'"]+)['"]/.exec(line)
        if(imported){
          const from=moduleName(path), to=moduleName(posix.join(posix.dirname(path),imported[1]))
          if(!imports.has(from))imports.set(from,new Map())
          imports.get(from)!.set(to,ref)
          if(from!==to){
            const back=imports.get(to)?.get(from)
            if(back)emit('cycle','medium','Two-way import candidate','Both changed modules add imports pointing at each other.',
              [path,back.path],[location(ref),location(back)],'Confirm module resolution and check initialization order.')
          }
        }
      }
      if(!plus.length&&!minus.length)continue
      if(isTest && plus.length) changedTest=true
      if(!isCode || isTest)continue
      edited.push(path)
      const before=unique(minus.map(nameOf).filter(Boolean)), after=unique(plus.map(nameOf).filter(Boolean))
      const context=nameOf(h.context)
      const oldName=before.slice(0,4).join(', ') || context || 'unidentified'
      const newName=after.slice(0,4).join(', ') || context || 'unidentified'
      const a=complexity(minus),b=complexity(plus)
      const lines=[path+' old L'+h.oldLine+' → new L'+h.newLine]
      emit('change',b-a>=4?'medium':'low',b-a>=4?'Branching increased':'Code change',
        oldName+' → '+newName+' · +'+plus.length+' / −'+minus.length+' lines · changed branch markers '+a+' → '+b,
        [path],lines,'Inspect this hunk in Changes and confirm branch coverage.')
      for(const name of before) if(!after.includes(name)&&minus.some(l=>nameOf(l)===name&&/^(export|public)\b/.test(l)))
        emit('api','medium','Public declaration removed or renamed',name+' is absent from this hunk’s added declarations.',[path],lines,
          'Check callers and run compatibility tests against the previous API.')
      const normalized=plus.filter(l=>l&&!/^\/\//.test(l)).join('\n')
      if(after.length===1&&normalized.length>=75&&plus.length>=3)
        index(bodies,digest(normalized),{path,line:h.newLine})
    }
    for(const [field,ref] of removedFields) if(!declarations.has(field)) index(fields,field,ref)
    if(!parsed)emit('opaque','medium','No text hunks', 'The supplied patch has no analyzable line changes for this path.',[path],[path],'Review binary, mode or malformed patch changes separately.')
  }
  for(const [name,refs] of fields){
    const uses=accesses.get(name)
    if(!uses) continue
    const declaration=refs[0], use=uses.find(r=>r.path!==declaration.path)
    if(use)emit('contract','high','Possible contract mismatch','A declaration of '+name+' was removed while another file adds a .'+name+' access.',
      [declaration.path,use.path],['Removed '+location(declaration),'Added '+location(use)],'Confirm both references describe the same model. Run a producer–consumer contract test.')
  }
  for(const [name,refs] of versions){
    const major=unique(refs.map(r=>r.version.replace(/^[~^]/,'').split('.')[0]))
    if(major.length>1 && new Set(refs.map(r=>r.path)).size>1)
      emit('versions','medium','Different dependency majors',name+' appears with major versions '+major.join(', '),
        refs.map(r=>r.path),refs.map(r=>location(r)+' '+r.version),'Check whether these packages share a runtime or require different versions intentionally.')
  }
  for(const refs of bodies.values()) if(new Set(refs.map(r=>r.path)).size>1)
    emit('duplicate','medium','Repeated function change','Matching added code appears in multiple files.',refs.map(r=>r.path),refs.map(location),
      'Check whether the repeated implementation should be shared.')
  if(edited.length&&!changedTest)
    emit('tests','medium','No added test lines observed','Source changed without added lines in a recognized test path.',edited,
      unique(edited).slice(0,20),'Confirm existing coverage or add targeted regression tests.')
  if(limited)emit('limit','medium','Partial patch analysis','Analysis reached a size limit.',[],['60,000 hunk lines, 2,000 characters per line or 1,000 findings'],'Review smaller patches independently.')
  const weight={high:0,medium:1,low:2}
  return [...findings.values()].sort((a,b)=>weight[a.severity]-weight[b.severity])
}
