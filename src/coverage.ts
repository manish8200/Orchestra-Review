import {statSync} from 'node:fs'
import {isAbsolute,join,relative,resolve,sep} from 'node:path'
import {real} from './correct.ts'
import {readText} from './storage.ts'

const code=/\.([cm]?[jt]sx?|py|java|kts?|go|rs|rb|php|cs|c|cc|cpp|cxx|h|hpp|swift|scala|mm?|vue|svelte|dart|exs?)$/i
const tests=/(^|\/)(tests?|__tests__|specs?)\/|\.(test|spec)\.[^/]+$|(^|\/)test_[^/]+\.py$|_test\.(go|py)$|Tests?\.(java|kt)$/

// Node's lcov report marks blank and comment lines as run, which would inflate the result.
function addedLines(chunk:string,path:string){
  const empty=/\.(py|rb)$/i.test(path)?/^\+\s*(#.*)?$/:/^\+\s*(\/\/.*)?$/
  const lines:number[]=[]
  let next=0
  for(const line of chunk.split('\n')){
    const hunk=/^@@ -\d+(?:,\d+)? \+(\d+)/.exec(line)
    if(hunk)next=Number(hunk[1])
    else if(!next)continue
    else if(line.startsWith('+')){
      if(!empty.test(line))lines.push(next)
      next++
    }
    else if(line.startsWith(' '))next++
  }
  return lines
}

function records(project:string,lcov:string){
  const files=new Map<string,Map<number,number>>()
  let hits:Map<number,number>|undefined
  for(const line of lcov.split(/\r?\n/)){
    if(line.startsWith('SF:')){
      const path=relative(project,real(resolve(project,line.slice(3)))).split(sep).join('/')
      const key=process.platform==='win32'?path.toLowerCase():path
      hits=files.get(key)??new Map()
      files.set(key,hits)
    }else if(line==='end_of_record')hits=undefined
    else if(hits){
      const da=/^DA:(\d+),(\d+)/.exec(line)
      if(da)hits.set(Number(da[1]),(hits.get(Number(da[1]))??0)+Number(da[2]))
    }
  }
  return files
}

// Nothing proves the lcov file came from this code. Anything that does not add up leaves coverage unverified.
export function changedCoverage(project:string,patch:string,lcov:string){
  if(!isAbsolute(lcov))lcov=resolve(lcov)
  const files=records(project,readText(lcov,16*1024*1024))
  if(!files.size)throw Error('No source files found in '+lcov)
  const written=statSync(lcov).mtimeMs
  const problems:string[]=[],excluded:string[]=[]
  let covered=0,total=0
  for(const chunk of patch.split(/^diff --git /m).slice(1)){
    const path=/^a\/(.+) b\/\1\r?\n/.exec(chunk)?.[1]
    if(!path||!code.test(path)||path.endsWith('.d.ts')||/^deleted file mode /m.test(chunk.split('\n',2)[1]))continue
    if(tests.test(path)){excluded.push(path);continue}
    if(/^(Binary files |GIT binary patch)/m.test(chunk)){problems.push(path+' is shown as binary');continue}
    const lines=addedLines(chunk,path)
    if(!lines.length)continue
    const hits=files.get(process.platform==='win32'?path.toLowerCase():path)
    if(!hits){problems.push(path+' is not in the coverage file');continue}
    if(statSync(join(project,path)).mtimeMs>written){problems.push(path+' changed after the coverage file was written');continue}
    for(const line of lines){
      const count=hits.get(line)
      if(count===undefined)continue
      total++
      if(count)covered++
    }
  }
  if(!total&&!problems.length)problems.push('no changed executable lines were found')
  return {coverage:problems.length?undefined:{covered,total},problems,excluded}
}
