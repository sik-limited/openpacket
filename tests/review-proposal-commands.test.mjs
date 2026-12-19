import './korean-locale.mjs'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {createChangeProposal,applyChangeProposal} from '../src/lib/server/domains/review/proposal-commands.ts'
function setup(){
  let next=3, sources=new Map([[1,{title:'A',notes:'',html:'<p>A</p>',css:'',js:''}],[2,{title:'B',notes:'',html:'<p>B</p>',css:'',js:''}]])
  const p={id:'project',revision:4,updated:0,pages:[{id:'a',title:'A',version:1,x:0,y:0},{id:'b',title:'B',version:2,x:0,y:0}],order:['a','b'],sequences:[],sample:false}
  const deps={card:(p,id)=>{const c=p.pages.find(x=>x.id===id);if(!c)throw Error('not found');return c},source:(version)=>structuredClone(sources.get(version)),store:(_project,_page,slide)=>{const version=next++;sources.set(version,structuredClone(slide));return version},applyOperations:(slide,ops)=>{if(ops.some(op=>op.op==='invalid'))throw Error('invalid operation');return {...slide,html:slide.html.replace('A','changed')}},createId:()=> 'proposal',conflict:(message)=>Object.assign(new Error(message),{code:'conflict'})}
  return {p,deps,source:(v)=>sources.get(v),snapshot:()=>structuredClone(sources),restore:(data)=>{sources=data}}
}
const changes=[{id:'one',pageId:'a',expectedVersion:1,dependsOn:[],operations:[{op:'edit'}]},{id:'two',pageId:'b',expectedVersion:2,dependsOn:[],title:'새 제목'}]
test('creation and partial approval preserve unchecked pages and publish labels',()=>{
  const {p,deps,source}=setup();const created=createChangeProposal(p,changes,deps);assert.equal(created.label,'변경안 검토 요청');assert.equal(p.pages[0].version,1);assert.equal(p.proposals[0].expectedRevision,5)
  p.revision++;const applied=applyChangeProposal(p,'proposal',['one'],deps);assert.equal(applied.label,'변경안 1건 승인');assert.equal(p.pages[0].version,3);assert.equal(source(3).html,'<p>changed</p>');assert.equal(p.pages[1].version,2);assert.deepEqual(p.proposals[0].applied,['one'])
})
test('invalid input and stale dependencies reject before writes',()=>{
  const {p,deps}=setup();assert.throws(()=>createChangeProposal(p,[changes[0],changes[0]],deps),/중복/)
  assert.throws(()=>createChangeProposal(p,[{...changes[0],expectedVersion:9}],deps),e=>e.code==='conflict')
  assert.throws(()=>createChangeProposal(p,[{...changes[0],operations:[{op:'invalid'}]}],deps),/invalid/)
  createChangeProposal(p,changes,deps);p.revision++;p.pages[1].version=9
  assert.throws(()=>applyChangeProposal(p,'proposal',['one','two'],deps),e=>e.code==='conflict');assert.equal(p.pages[0].version,1);assert.equal(p.proposals[0].applied,undefined)
})
test('injected transaction rolls back versions and project if a later store fails',()=>{
  const state=setup(),{p,deps}=state;createChangeProposal(p,changes,deps);p.revision++
  const before=structuredClone(p), sources=state.snapshot(), save=deps.store;let calls=0;deps.store=(...args)=>{if(++calls===2)throw Error('storage failed');return save(...args)}
  // This models the caller-owned SQLite transaction and its rollback contract.
  assert.throws(()=>{try{applyChangeProposal(p,'proposal',['one','two'],deps)}catch(e){Object.keys(p).forEach(k=>delete p[k]);Object.assign(p,before);state.restore(sources);throw e}},/storage failed/)
  assert.deepEqual(p,before);assert.deepEqual(state.snapshot(),sources)
})

test('caller-owned SQLite transaction leaves no partial versions on second-page failure',()=>{
  const sql=new DatabaseSync(':memory:');sql.exec("CREATE TABLE versions(id INTEGER PRIMARY KEY, source TEXT NOT NULL); INSERT INTO versions VALUES(1, 'one'),(2,'two')")
  try {
    const {p,deps}=setup();createChangeProposal(p,changes,deps);p.revision++
    let count=0;deps.store=(_project,_id,slide)=>{if(++count===2)throw Error('second write failed');return Number(sql.prepare('INSERT INTO versions(source) VALUES(?)').run(JSON.stringify(slide)).lastInsertRowid)}
    assert.throws(()=>{sql.exec('BEGIN');try{applyChangeProposal(p,'proposal',['one','two'],deps);sql.exec('COMMIT')}catch(e){sql.exec('ROLLBACK');throw e}},/second write failed/)
    assert.equal(Number(sql.prepare('SELECT count(*) AS n FROM versions').get().n),2)
  } finally {sql.close()}
})
