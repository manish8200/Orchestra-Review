// Bounded strict JSON; duplicate members and prototype keys are rejected.
export class ParseError extends Error {}
const forbidden = new Set(['__proto__','constructor','prototype']);
export function strictJSON(text: string): unknown {
  let i=0, nodes=0;
  const bad=()=>{throw new ParseError('Malformed, ambiguous or oversized JSON');};
  const ws=()=>{while(i<text.length && /[ \r\n\t]/.test(text[i])) i++;};
  function str(){
    const start=i++;
    while(i<text.length){
      const ch=text[i++];
      if(ch==='\\'){ if(i>=text.length) bad(); i++; }
      else if(ch==='"'){try{return JSON.parse(text.slice(start,i));}catch{bad();}}
    }
    bad();
  }
  function value(depth:number): any {
    if(++nodes>20000 || depth>40) bad();
    ws();const ch=text[i];
    if(ch==='"') return str();
    if(ch==='{'){
      i++; const out=Object.create(null); ws();if(text[i]==='}'){i++;return out;}
      for(;;){
        ws();if(text[i]!=='"') bad(); const k=str();
        if(forbidden.has(k)||Object.hasOwn(out,k)) bad();
        ws();if(text[i++]!==':') bad();out[k]=value(depth+1);
        ws();if(text[i]==='}'){i++;return out;}if(text[i++]!==',')bad();
      }
    }
    if(ch==='['){
      i++;const out:any[]=[];ws();if(text[i]===']'){i++;return out;}
      for(;;){out.push(value(depth+1));ws();if(text[i]===']'){i++;return out;}if(text[i++]!==',')bad();}
    }
    const m=/^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(text.slice(i));
    if(!m) bad();
    i+=m![0].length; const v=JSON.parse(m![0]);
    if(typeof v==='number'&&(!Number.isFinite(v)||Number.isInteger(v)&&!Number.isSafeInteger(v)))bad();
    return v;
  }
  const result=value(0);ws();if(i!==text.length)bad();return result;
}
export function object(v:any): boolean {return v!==null && typeof v==='object' && !Array.isArray(v);}
