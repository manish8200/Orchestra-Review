export type Status = 'verified' | 'failed' | 'unverified' | 'stale' | 'review'
export interface Review {
  version: 1
  findings?: import("./analysis.ts").Finding[]
  source?:string
  policyHash?:string
  history?: import("./history.ts").Summary[]
  patch?: {path:string,reported:boolean,diff:string}[]
  id: string
  title: string
  profile: string
  snapshot: string
  verdict: string
  requirements: {id:string, text:string, status:Status, tasks:string[], evidence:string[], reason:string}[]
  tasks: {id:string, role:string, objective:string, status:string, attempts:number, files:string[], parent?:string, thread?:string, operation?:string}[]
  checks: {name:string, status:Status, detail:string}[]
  events: {time:string, task:string, kind:string, detail:string}[]
  decisions: string[]
  issues: string[]
}
