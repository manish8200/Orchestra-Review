import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,realpathSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {DatabaseSync} from 'node:sqlite'
import {exhausted,worker} from '../src/worker.ts'

function setup(t){
  const dir=realpathSync(mkdtempSync(join(tmpdir(),'worker-')))
  const open:ReturnType<typeof worker>[]=[]
  // Windows cannot remove an open database.
  t.after(()=>{
    for(const w of open)try{w.close()}catch{}
    rmSync(dir,{recursive:true,force:true})
  })
  return ()=>{const w=worker(join(dir,'worker.sqlite'));open.push(w);return w}
}
test('lease excludes other workers, expires after crash and retry stops across restart',t=>{
  const make=setup(t),a=make(),b=make()
  a.acquire(100);assert.throws(()=>b.acquire(101),/busy.*10 minutes/)
  b.acquire(600101);assert.throws(()=>a.finish(true),/expired/);a.close()
  assert.equal(b.finish(false),1)
  assert.equal(b.notice('blocked','abc'),true);b.close()
  for(let i=2;i<=4;i++){const w=make();w.acquire();assert.equal(w.finish(false),i);w.close()}
  const c=make();assert.throws(()=>c.acquire(),{message:exhausted});assert.equal(c.notice('blocked','abc'),false);c.resume();c.acquire();assert.equal(c.finish(true),0)
})
test('renew keeps another worker out past the first expiry',t=>{
  const make=setup(t),a=make(),b=make()
  a.acquire(100)
  a.renew(500000)
  assert.throws(()=>b.acquire(600101),/busy/)
  b.acquire(1100001)
  assert.throws(()=>a.renew(),/expired/)
})
test('release frees only its own lease and keeps the retry count',t=>{
  const make=setup(t),a=make(),b=make()
  a.acquire();a.finish(false);a.acquire()
  b.release()
  assert.throws(()=>b.acquire(),/busy/)
  a.release()
  b.acquire()
  assert.equal(b.status().failures,1)
})
test('a worker can take back its own lease',t=>{
  const make=setup(t),a=make(),b=make()
  a.acquire(100)
  a.acquire(101)
  assert.throws(()=>b.acquire(102),/busy/)
  assert.equal(a.finish(true),0)
})
test('a failed resume keeps the retry count',t=>{
  const dir=realpathSync(mkdtempSync(join(tmpdir(),'worker-')))
  const file=join(dir,'worker.sqlite'),w=worker(file),db=new DatabaseSync(file)
  t.after(()=>{
    db.close();w.close()
    rmSync(dir,{recursive:true,force:true})
  })
  for(let i=0;i<4;i++){w.acquire();w.finish(false)}
  w.notice('retries-exhausted','queue')
  db.exec("CREATE TRIGGER keep BEFORE DELETE ON notices BEGIN SELECT RAISE(ABORT,'kept'); END")
  assert.throws(()=>w.resume(),/kept/)
  assert.equal(w.status().failures,4)
  db.exec('DROP TRIGGER keep')
  w.resume()
  assert.equal(w.status().failures,0)
})
test('the exhausted notice can fire again after resume',t=>{
  const w=setup(t)()
  assert.throws(()=>w.resume(),/No exhausted worker/)
  for(let i=0;i<4;i++){w.acquire();w.finish(false)}
  assert.equal(w.notice('retries-exhausted','queue'),true)
  assert.equal(w.notice('retries-exhausted','queue'),false)
  assert.equal(w.notice('blocked','abc'),true)
  w.resume()
  assert.equal(w.notice('retries-exhausted','queue'),true)
  assert.equal(w.notice('blocked','abc'),false)
})
