import {homedir} from 'node:os'
import {dirname,join,resolve} from 'node:path'
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {readProof} from './storage.ts'
import {validatePolicy} from './policy.ts'

export function packageVersion():string {
  return JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8')).version
}

export function setup(action:'init'|'validate',file?:string){
  const path=file?resolve(file):resolve(process.env.ORCHESTRA_REVIEW_HOME||join(homedir(),'.orchestra-review'),'policy.json')
  if(action==='init'){
    const template=readFileSync(new URL('../examples/policy.json',import.meta.url),'utf8')
    validatePolicy(JSON.parse(template))
    mkdirSync(dirname(path),{recursive:true,mode:0o700})
    try{writeFileSync(path,template,{flag:'wx',mode:0o600})}
    catch(e){
      if((e as NodeJS.ErrnoException).code==='EEXIST')throw Error('Policy already exists. No changes made. '+path)
      throw e
    }
  }
  validatePolicy(readProof(path))
  return (action==='init'?'Created policy at ':'Valid policy at ')+path+'\nUse --policy with this path to apply it to a review.'
}
