import './korean-locale.mjs'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {parseDocument,DomUtils} from 'htmlparser2'
import {createGroupFromSubmission} from '../src/lib/server/domains/history/submission-restore-command.ts'
import {initializeSubmissions,freezeSubmission,readSubmission} from '../src/lib/server/domains/history/freeze.ts'
import {initializeAssets,putAsset,getAsset} from '../src/lib/server/domains/library/assets.ts'
import {setVersionAssets} from '../src/lib/server/domains/library/asset-refs.ts'
import {referencedAssetHashes} from '../src/lib/domains/library/asset-references.ts'
import {planSubmissionRestore} from '../src/lib/server/domains/history/restore-plan.ts'
import {submissionSnapshot} from '../src/lib/server/domains/history/snapshot.ts'
function setup(){
  const db=new DatabaseSync(':memory:');db.exec('CREATE TABLE projects(id TEXT PRIMARY KEY,revision INTEGER,updated INTEGER,data TEXT); CREATE TABLE versions(version INTEGER PRIMARY KEY,source TEXT NOT NULL,wiki TEXT NOT NULL)');initializeAssets(db);initializeSubmissions(db)
  const pageSize={unit:'px',width:1280,height:720}
  const project={id:'owner',type:'portfolio',pageSize,title:'프로젝트',revision:4,updated:0,pages:[{id:'existing',title:'원본',version:100,x:0,y:0}],order:['existing'],slideGroups:[],sample:false}
  db.prepare('INSERT INTO projects VALUES(?,?,?,?)').run(project.id,project.revision,0,JSON.stringify(project))
  const image=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/a6cAAAAASUVORK5CYII=','base64'),asset=putAsset(db,project.id,'image.png',image)
  const snapshot={projectId:'original-before-backup',revision:2,order:['a','b'],pages:[{id:'a',version:11,pageSize,title:'첫 장',content:{html:`<h1 data-common-key="name">제출 당시</h1><img src="asset://${asset.hash}">`,css:'',js:''},assetHashes:[asset.hash]},{id:'b',version:12,pageSize,title:'둘째 장',content:{html:'<span data-template="page-number">2</span>',css:'',js:''},assetHashes:[]}]}
  const bytes=Buffer.from('immutable submitted bytes'),saved=freezeSubmission(db,{projectId:project.id,revision:2,format:'pdf',company:'회사',role:'역할',posting:'채용 공고',snapshot,bytes})
  let id=0
  const deps={db,readSubmission,getAsset,referencedAssetHashes,planSubmissionRestore,createId:()=>`new-${++id}`,store:(projectId,pageId,slide)=>{const version=Number(db.prepare('INSERT INTO versions(source,wiki) VALUES(?,?)').run(JSON.stringify(slide),'{}').lastInsertRowid);setVersionAssets(db,projectId,version,referencedAssetHashes(slide));return version}}
  return {db,project,asset,saved,bytes,snapshot,deps}
}
test('restore makes detached pages and sequence while retaining immutable submitted bytes',()=>{
  const {db,project,saved,bytes,deps,asset}=setup()
  try {
    db.exec('BEGIN');const result=createGroupFromSubmission(project,{submissionId:saved.id,name:'편집용'},deps);db.exec('COMMIT')
    assert.equal(result.label,'제출본에서 편집용 그룹 생성');assert.deepEqual(result.pageIds,['new-1','new-2']);assert.equal(result.groupId,'new-3');assert.deepEqual(project.order,['existing'])
    assert.deepEqual(project.slideGroups[0].sourceSubmission,{id:saved.id,projectId:'original-before-backup',revision:2});assert.equal(project.slideGroups[0].job,'채용 공고')
    const pages=project.pages.slice(1);assert.deepEqual(pages.map(p=>p.visibility),['review','review']);assert.notEqual(pages[0].version,11)
    assert.deepEqual(pages.map(({pageSize})=>pageSize),Array(2).fill({unit:'px',width:1280,height:720}))
    const slide=JSON.parse(db.prepare('SELECT source FROM versions WHERE version=?').get(pages[0].version).source)
    assert.match(DomUtils.textContent(parseDocument(slide.html)),/제출 당시/);assert.doesNotMatch(slide.html,/data-common-key|data-template/);assert.match(slide.html,new RegExp(asset.hash))
    assert.equal(Number(db.prepare('SELECT count(*) AS n FROM version_assets WHERE version=?').get(pages[0].version).n),1)
    assert.deepEqual(readSubmission(db,saved.id).bytes,bytes)
  } finally {db.close()}
})
test('project ownership, asset reference integrity, asset access, and file hashes reject before copying',()=>{
  const {db,project,asset,saved,deps}=setup()
  try {
    assert.throws(()=>createGroupFromSubmission({...project,id:'other'},{submissionId:saved.id,name:'x'},deps),/이 프로젝트/)
    const original=deps.referencedAssetHashes;deps.referencedAssetHashes=()=>[]
    assert.throws(()=>createGroupFromSubmission(project,{submissionId:saved.id,name:'x'},deps),/참조가 일치하지/);deps.referencedAssetHashes=original
    db.prepare('DELETE FROM project_assets WHERE project=? AND hash=?').run(project.id,asset.hash)
    assert.throws(()=>createGroupFromSubmission(project,{submissionId:saved.id,name:'x'},deps),/자산을 찾지/)
    db.exec('DROP TRIGGER submissions_no_update');db.prepare('UPDATE submissions SET bytes=? WHERE id=?').run(Buffer.from('tampered'),saved.id)
    assert.throws(()=>createGroupFromSubmission(project,{submissionId:saved.id,name:'x'},deps),/무결성/)
    assert.equal(project.pages.length,1);assert.equal(Number(db.prepare('SELECT count(*) AS n FROM versions').get().n),0)
  } finally {db.close()}
})
test('caller transaction rolls back first version if second storage fails',()=>{
  const {db,project,saved,deps}=setup();let calls=0;const store=deps.store;deps.store=(...args)=>{if(++calls===2)throw Error('저장 실패');return store(...args)}
  try {
    const before=structuredClone(project)
    assert.throws(()=>{db.exec('BEGIN');try{createGroupFromSubmission(project,{submissionId:saved.id,name:'x'},deps);db.exec('COMMIT')}catch(e){db.exec('ROLLBACK');throw e}},/저장 실패/)
    assert.equal(Number(db.prepare('SELECT count(*) AS n FROM versions').get().n),0);assert.equal(Number(db.prepare('SELECT count(*) AS n FROM version_assets').get().n),0)
    // Caller discards the mutated project after rollback; its persisted row remains unchanged.
    assert.deepEqual(JSON.parse(db.prepare('SELECT data FROM projects WHERE id=?').get(before.id).data),before)
  } finally {db.close()}
})

test('freezing a mixed presentation records effective sizes independently of later project changes', () => {
  const { db, project, deps } = setup()
  try {
    const square = { unit: 'px', width: 1080, height: 1080 }
    const paper = { unit: 'mm', width: 210, height: 297 }
    project.pageSize = { ...square }
    project.pages.push({ id: 'paper', title: 'Paper', version: 101, x: 0, y: 0, pageSize: { ...paper } })
    const slide = { title: 'Content', notes: '', html: '<p>Content</p>', css: '', js: '' }
    const snapshot = submissionSnapshot(db, project, ['existing', 'paper'], () => slide, (_p, _id, source) => source)
    project.pageSize.width = 1200
    project.pages[1].pageSize.height = 420
    assert.deepEqual(snapshot.pages.map(({ pageSize }) => pageSize), [square, paper])
    const saved = freezeSubmission(db, {
      projectId: project.id,
      revision: project.revision,
      format: 'pdf',
      company: '',
      role: '',
      posting: '',
      snapshot,
      bytes: Uint8Array.of(1)
    })
    const restored = createGroupFromSubmission(project, { submissionId: saved.id, name: 'Restored sizes' }, deps)
    assert.deepEqual(project.pages.filter(({ id }) => restored.pageIds.includes(id)).map(({ pageSize }) => pageSize), [
      square, paper
    ])
  } finally {
    db.close()
  }
})
