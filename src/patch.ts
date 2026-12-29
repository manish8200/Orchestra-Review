import type { Review } from './types.ts'

// Input is a local Git unified diff. Treat every line as display data.
export function attachPatch(report:Review, text:string) {
  const chunks=text.replaceAll('\r\n','\n').split(/^diff --git /m)
  if(chunks.shift()?.trim()) throw Error('Expected a Git unified diff')
  const files = new Set(report.tasks.flatMap(t=>t.files).map(p=>p.replaceAll('\\','/')))
  const seen=new Set<string>()
  report.patch=chunks.map(chunk=>{
    const header=chunk.split('\n',1)[0]
    const match=/^a\/(.+) b\/\1$/.exec(header)
    if(!match || seen.has(match[1])) throw Error('Expected unique unquoted paths. Export with --no-renames and standard a/ b/ prefixes.')
    const path=match[1]
    seen.add(path)
    const reported=files.has(path)
    if(!reported)report.issues.push('No agent reported this diff path · '+path)
    return {path,reported,diff:'diff --git '+chunk}
  })
  for(const path of files) if(!seen.has(path))report.issues.push('Reported path absent from supplied diff · '+path)
}
