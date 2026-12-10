import './korean-locale.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { createBackup,checksum } from '../src/lib/server/domains/history/backup.ts'
import { restoreBackup } from '../src/lib/server/domains/history/restore-copy.ts'
import { initializeSubmissions,freezeSubmission } from '../src/lib/server/domains/history/freeze.ts'
import { resolveActivePresentation } from '../src/lib/domains/sequences/presentation.ts'
function setup(){const db=new DatabaseSync(':memory:');db.exec('CREATE TABLE projects(id TEXT PRIMARY KEY,revision INTEGER,updated INTEGER,data TEXT); CREATE TABLE versions(version INTEGER PRIMARY KEY,source TEXT,wiki TEXT); CREATE TABLE history(project TEXT,revision INTEGER,at INTEGER,kind TEXT,label TEXT,data TEXT,PRIMARY KEY(project,revision))');initializeSubmissions(db);return db}
test('restore preserves presentation overrides, slots and saved submission links with fresh IDs',()=>{
 const source=setup(),target=setup()
 const slide={title:'Page',notes:'',css:'',js:'',html:'<h1 data-element-id="title">old</h1><span data-template="page-number"></span>'}
 source.prepare('INSERT INTO versions VALUES(?,?,?)').run(1,JSON.stringify(slide),JSON.stringify({id:'page'}))
 source.prepare('INSERT INTO versions VALUES(?,?,?)').run(2,JSON.stringify(slide),JSON.stringify({id:'page'}))
 const portrait={unit:'mm',width:210,height:297}, wide={unit:'px',width:1920,height:1080}, historical={unit:'px',width:1024,height:768}
 const submission=freezeSubmission(source,{projectId:'p',revision:1,format:'pdf',company:'',role:'',posting:'',snapshot:{pages:[{pageSize:portrait}]},bytes:new Uint8Array([1])})
 const override={elementId:'title',sourceVersion:'1',text:'custom'}
 const p={id:'p',type:'portfolio',title:'Project',revision:1,updated:1,pageSize:wide,pages:[{id:'page',version:1,title:'Page',pageSize:portrait}],order:['page'],baseOrder:['page'],coverPageId:'page',defaultOverrides:{page:[override]},activeGroupId:'s',slideGroups:[{id:'s',name:'S',job:'',order:['page'],numberCover:true,overrides:{page:[override]},sourceSubmission:{id:submission.id,projectId:'original-project',revision:9}}]}
 source.prepare('INSERT INTO projects VALUES(?,?,?,?)').run('p',1,1,JSON.stringify(p))
 source.prepare('INSERT INTO history VALUES(?,?,?,?,?,?)').run('p',1,1,'save','saved',JSON.stringify(p))
 const old=structuredClone(p);old.revision=0;old.pageSize=historical;delete old.pages[0].pageSize;old.defaultOverrides.page[0].sourceVersion='2'
 source.prepare('INSERT INTO history VALUES(?,?,?,?,?,?)').run('p',0,0,'save','old',JSON.stringify(old))
 const archive=createBackup(source,'p'),first=restoreBackup(target,archive),second=restoreBackup(target,archive)
 const read=id=>JSON.parse(target.prepare('SELECT data FROM projects WHERE id=?').get(id).data)
 const a=read(first.projectId),b=read(second.projectId),page=a.pages[0]
 assert.deepEqual(a.pageSize,wide);assert.deepEqual(page.pageSize,portrait)
 assert.notEqual(page.id,b.pages[0].id);assert.equal(a.coverPageId,page.id)
 assert.equal(a.defaultOverrides[page.id][0].sourceVersion,String(page.version))
 assert.equal(a.slideGroups[0].overrides[page.id][0].sourceVersion,String(page.version))
 const text=resolveActivePresentation(a,page.id,slide).html
 assert.match(text,/>custom<\/h1>/);assert.match(text,/>1<\/span>/)
 const ref=a.slideGroups[0].sourceSubmission
 assert.notEqual(ref.id,submission.id);assert.equal(ref.projectId,'original-project');assert.equal(ref.revision,9)
 assert.ok(target.prepare('SELECT 1 FROM submissions WHERE id=? AND project_id=?').get(ref.id,a.id))
 assert.deepEqual(JSON.parse(target.prepare('SELECT snapshot FROM submissions WHERE id=?').get(ref.id).snapshot).pages[0].pageSize,portrait)
 assert.notEqual(ref.id,b.slideGroups[0].sourceSubmission.id)
 const older=JSON.parse(target.prepare('SELECT data FROM history WHERE project=? AND revision=0').get(a.id).data)
 assert.deepEqual(older.pageSize,historical);assert.equal(older.pages[0].pageSize,undefined)
 const oldVersion=Number(older.defaultOverrides[page.id][0].sourceVersion)
 assert.notEqual(oldVersion,page.version);assert.ok(target.prepare('SELECT 1 FROM versions WHERE version=?').get(oldVersion))
 const envelope=JSON.parse(Buffer.from(archive).toString()),payload=JSON.parse(envelope.payload)
 assert.ok(payload.versions.every(version=>!Object.hasOwn(version,'thumb')))
 const current=JSON.parse(payload.project.data);current.defaultOverrides.page[0].sourceVersion='999';payload.project.data=JSON.stringify(current)
 envelope.payload=JSON.stringify(payload);envelope.sha256=checksum(envelope.payload)
 assert.throws(()=>restoreBackup(target,Buffer.from(JSON.stringify(envelope))),/참조/)
 current.defaultOverrides.page[0].sourceVersion='1';current.pages[0].pageSize={...portrait,width:0};payload.project.data=JSON.stringify(current)
 envelope.payload=JSON.stringify(payload);envelope.sha256=checksum(envelope.payload)
 assert.throws(()=>restoreBackup(target,Buffer.from(JSON.stringify(envelope))),/참조/)
 assert.equal(target.prepare('SELECT count(*) n FROM projects').get().n,2)
 source.close();target.close()
})
