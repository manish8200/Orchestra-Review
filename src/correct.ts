import {spawnSync} from 'node:child_process'
import {lstatSync,realpathSync} from 'node:fs'
import {delimiter,isAbsolute,join,relative,resolve,sep} from 'node:path'
import {fileURLToPath} from 'node:url'

export function real(path:string){
  try{return realpathSync.native(path)}catch{return resolve(path)}
}
export function inside(root:string,path:string){
  const rel=relative(root,path)
  return !rel||(!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep))
}
// Windows starts a bare program name from the current folder first, which an agent may be able to write to.
export function findProgram(name:string,roots:string[],path=process.env.PATH??''):string|undefined{
  const blocked=roots.map(real)
  for(const dir of path.split(delimiter).map(d=>d.replace(/^"(.*)"$/,'$1'))){
    if(!isAbsolute(dir))continue
    const file=join(dir,name)
    try{if(lstatSync(file).isDirectory())continue}catch{continue}
    if(![real(dir),real(file)].some(p=>blocked.some(root=>inside(root,p))))return file
  }
}
export function findPython(roots:string[],path?:string){
  return findProgram(process.platform==='win32'?'python.exe':'python3',roots,path)
}
export function correct(args:string[]){
  const at=args.findIndex(a=>a==='--project'||a.startsWith('--project='))
  const project=at<0?undefined:args[at].includes('=')?args[at].slice('--project='.length):args[at+1]
  const python=findPython([process.cwd(),...project?[project]:[]])
  if(!python)throw Error('Correction requires Python 3.10 or newer on PATH, installed outside the project')
  const script=fileURLToPath(new URL('../bridge/remediate.py',import.meta.url))
  const result=spawnSync(python,['-I',script,...args],{stdio:'inherit',shell:false,
    env:{...process.env,NoDefaultCurrentDirectoryInExePath:'1'}})
  if(result.error)throw Error('Correction could not start Python')
  process.exitCode=result.status??1
}
