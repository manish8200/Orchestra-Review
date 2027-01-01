import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {readFileSync,statSync} from 'node:fs'
import {join} from 'node:path'
import {findProgram} from './correct.ts'

// The snapshot leaves these out, so the patch does too.
const skipped=new Set(['.git','.orchestra','node_modules','__pycache__','.venv'])
const diff=['diff','--no-color','--no-ext-diff','--no-textconv','--no-renames','--src-prefix=a/','--dst-prefix=b/']

// An agent can write to .git, so nothing configured there may run a program or hide a change.
function runner(project:string){
  const git=findProgram(process.platform==='win32'?'git.exe':'git',[project])
  if(!git)throw Error('Install Git outside the project and put it on PATH')
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.toUpperCase().startsWith('GIT_')))
  Object.assign(env,{GIT_OPTIONAL_LOCKS:'0',GIT_NO_REPLACE_OBJECTS:'1',GIT_NO_LAZY_FETCH:'1',NoDefaultCurrentDirectoryInExePath:'1'})
  return (args:string[],ok=[0])=>{
    const r=spawnSync(git,['-c','core.fsmonitor=false','-c','core.hooksPath=/dev/null','-c','core.quotePath=false',...args],
      {cwd:project,env,encoding:'utf8',maxBuffer:8*1024*1024,timeout:60000,shell:false,windowsHide:true})
    if(r.error||r.status===null||!ok.includes(r.status))throw Error('Git could not read the project. git '+args[0]+' failed.')
    return r.stdout
  }
}

function unchanged(project:string,path:string,recorded:string){
  const file=join(project,path)
  let stat
  try{stat=statSync(file)}catch{return recorded==='deleted'}
  return stat.isFile() && createHash('sha256').update(readFileSync(file)).digest('hex')===recorded
}

export function buildPatch(project:string,options:{base?:string,since?:string,baseline?:Record<string,unknown>}){
  const git=runner(project)
  const config=git(['config','--list','--show-scope','-z']).split('\0')
  for(let i=0;i+1<config.length;i+=2){
    const key=config[i+1].split('\n',1)[0].toLowerCase()
    if(['local','worktree'].includes(config[i])&&(key.startsWith('filter.')||key==='core.worktree'))
      throw Error('Refusing to build a patch while the project Git config sets '+key+'. Remove it after checking what it does.')
  }
  if(git(['ls-files','-v','-z']).split('\0').some(line=>/^([a-z]|S) /.test(line)))
    throw Error('Refusing to build a patch while Git is told to ignore changes to tracked files (assume-unchanged or skip-worktree)')
  const base=git(['rev-parse','--verify','--end-of-options',(options.base??'HEAD')+'^{commit}']).trim()
  if(!options.base){
    const committed=Number(/^committer .* (\d+) [+-]\d{4}$/m.exec(git(['cat-file','commit',base]))?.[1])
    const started=Date.parse(options.since??'')/1000
    if(!(committed<=started))throw Error('HEAD may include commits made during this run. Pass --base with the commit the run started from.')
  }
  const wanted=(path:string)=>!!path&&!path.split('/').some(part=>skipped.has(part))
  const changed=git([...diff,'--relative','--name-only','-z',base,'--']).split('\0').filter(wanted)
  const added=git(['ls-files','--others','--exclude-standard','-z']).split('\0').filter(wanted)
  const excluded:string[]=[]
  let patch=''
  for(const [paths,untracked] of [[changed,false],[added,true]] as const){
    for(const path of paths){
      const recorded=options.baseline?.[path]
      if(typeof recorded==='string'&&unchanged(project,path,recorded)){excluded.push(path);continue}
      // --no-index exits 1 when the files differ.
      patch+=untracked ? git([...diff,'--no-index','--','/dev/null',path],[0,1])
        : git(['--literal-pathspecs',...diff,'--relative',base,'--',path])
    }
  }
  return {base,patch,excluded}
}
