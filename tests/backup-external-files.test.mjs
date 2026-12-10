import {test} from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,writeFileSync,unlinkSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {createBackup} from '../src/lib/server/domains/history/backup.ts'
import {restoreBackup} from '../src/lib/server/domains/history/restore-copy.ts'
function setup(){const db=new DatabaseSync(':memory:');db.exec('CREATE TABLE projects(id TEXT PRIMARY KEY,revision INTEGER,updated INTEGER,data TEXT); CREATE TABLE versions(version INTEGER PRIMARY KEY,source TEXT,wiki TEXT); CREATE TABLE history(project TEXT,revision INTEGER,at INTEGER,kind TEXT,label TEXT,data TEXT,PRIMARY KEY(project,revision))');return db}
test('backup records historical external files and checks restore availability',()=>{
 const dir=mkdtempSync(join(tmpdir(),'backup-external-')),available=join(dir,'available.txt'),missing=join(dir,'missing.txt')
 const source=setup(),target=setup()
 try {
  writeFileSync(available,'a');writeFileSync(missing,'b')
  source.prepare('INSERT INTO versions VALUES(?,?,?)').run(1,JSON.stringify({html:'x'}),JSON.stringify({id:'page'}))
  const evidence=path=>({id:path,source:{kind:'file',pageId:'page',version:'1',path}})
  const p={id:'p',type:'portfolio',pageSize:{unit:'px',width:1280,height:720},revision:2,updated:1,pages:[{id:'page',version:1}],order:['page'],slideGroups:[],evidence:[evidence(available)]}
  const previous={...p,revision:1,evidence:[evidence(missing)]}
  source.prepare('INSERT INTO projects VALUES(?,?,?,?)').run('p',2,1,JSON.stringify(p))
  source.prepare('INSERT INTO history VALUES(?,?,?,?,?,?)').run('p',1,1,'save','old',JSON.stringify(previous))
  source.prepare('INSERT INTO history VALUES(?,?,?,?,?,?)').run('p',2,1,'save','new',JSON.stringify(p))
  const backup=createBackup(source,'p');unlinkSync(missing)
  const restored=restoreBackup(target,backup)
  assert.deepEqual(restored.externalReferences.map(x=>[x.path,x.included,x.available]).sort(),[[available,false,true],[missing,false,false]].sort())
  assert.deepEqual(restored.missingExternalReferences.map(x=>x.path),[missing])
 }finally{source.close();target.close();rmSync(dir,{recursive:true,force:true})}
})
