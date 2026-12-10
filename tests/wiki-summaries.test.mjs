import './korean-locale.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { generateSummary, readSummary } from '../src/lib/server/domains/knowledge/summaries.ts'
function fixture(){
  const db=new DatabaseSync(':memory:'); db.exec('CREATE TABLE projects(id TEXT PRIMARY KEY, data TEXT NOT NULL); CREATE TABLE versions(version INTEGER PRIMARY KEY, wiki TEXT NOT NULL)')
  const add=(version,id,body,notes='')=>db.prepare('INSERT INTO versions VALUES(?,?)').run(version,JSON.stringify({id,title:id,body,notes}))
  const save=(id,pages)=>db.prepare('INSERT OR REPLACE INTO projects VALUES(?,?)').run(id,JSON.stringify({pages}))
  add(1,'a','React 프로젝트 구축','팀 리드');add(2,'b','접근성 개선');add(3,'x','별도 프로젝트')
  save('one',[{id:'a',version:1},{id:'b',version:2}]);save('two',[{id:'x',version:3}])
  return {db,add,save}
}
const cite=(pageId,version,field,quote,start=0)=>({pageId,version,field,start,end:start+quote.length,quote})
test('verified per-sentence citations and selective dependency invalidation',async()=>{
  const {db,add,save}=fixture()
  try {
    const first=await generateSummary(db,'one','a',async()=>[{text:'React 개발과 접근성을 개선했다.',sources:[cite('a',1,'body','React'),cite('b',2,'body','접근성')]}])
    assert.equal(first.status,'ready')
    await generateSummary(db,'two','x',async()=>[{text:'별도 작업',sources:[cite('x',3,'body','별도')]}])
    add(4,'b','접근성 개선 후속');save('one',[{id:'a',version:1},{id:'b',version:4}])
    assert.equal(readSummary(db,'one','a').status,'stale'); assert.equal(readSummary(db,'two','x').status,'ready')
    assert.equal(db.prepare('SELECT count(*) AS n FROM wiki_summaries').get().n,2)
    await assert.rejects(generateSummary(db,'one','a',async()=>[{text:'잘못된 근거',sources:[cite('a',1,'body','없는 문구')]}]),/원문 위치/)
    await assert.rejects(generateSummary(db,'one','a',async()=>[{text:'다른 프로젝트',sources:[cite('x',3,'body','별도')]}]),/없는 장/)
  } finally {db.close()}
})
test('late results are discarded, unavailable models leave search sources unchanged',async()=>{
  const {db,add,save}=fixture()
  try {
    let finish; const pending=generateSummary(db,'one','a',()=>new Promise((resolve)=>{finish=resolve}))
    add(4,'a','새로운 내용');save('one',[{id:'a',version:4},{id:'b',version:2}]);finish([{text:'과거 요약',sources:[cite('a',1,'body','React')]}])
    assert.equal((await pending).status,'stale');assert.equal(db.prepare('SELECT count(*) AS n FROM wiki_summaries').get().n,0)
    const unavailable=await generateSummary(db,'one','a',async()=>null);assert.equal(unavailable.status,'unavailable');assert.match(unavailable.message,/검색/)
    assert.match(String(db.prepare('SELECT wiki FROM versions WHERE version=1').get().wiki),/React/)
  } finally {db.close()}
})
