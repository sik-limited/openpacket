import './korean-locale.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { initializeAssets, putAsset } from '../src/lib/server/domains/library/assets.ts'
import { setVersionAssets } from '../src/lib/server/domains/library/asset-refs.ts'
import { previewCopy, signCopyPreview, verifyCopyPreview } from '../src/lib/server/domains/library/copy-preview.ts'

test('copy preview reports references and omits notes, job and source content',()=>{
 const db=new DatabaseSync(':memory:');db.exec("CREATE TABLE projects(id TEXT PRIMARY KEY); INSERT INTO projects VALUES('source'),('target'); CREATE TABLE versions(version INTEGER PRIMARY KEY); INSERT INTO versions VALUES(1)");initializeAssets(db)
 const asset=putAsset(db,'source','image',new Uint8Array([137,80,78,71,13,10,26,10,1]));setVersionAssets(db,'source',1,[asset.hash])
 const from={id:'source',revision:2,pages:[{id:'a',version:1,title:'A',visibility:'internal'}],dependencies:{a:{requires:['b'],companions:['c']}},sequences:[{job:'SECRET JOB'}]}
 const to={id:'target',revision:4,commonValues:{},pages:[],sequences:[]}
 const slide={title:'A',html:`<p data-common-key="name">a</p><img src="asset://${asset.hash}">`,css:'',js:'',notes:'PRIVATE NOTES'}
 const result=previewCopy(db,from,to,['a'],()=>slide)
 assert.equal(result.valid,true);assert.equal(result.pages[0].visibility,'internal')
 assert.deepEqual(result.pages[0].assetHashes,[asset.hash]);assert.deepEqual(result.missing.map(x=>x.kind),['commonValue','prerequisite','companion'])
 assert.ok(!JSON.stringify(result).includes('PRIVATE NOTES'));assert.ok(!JSON.stringify(result).includes('SECRET JOB'))
 assert.equal(previewCopy(db,from,to,['missing'],()=>slide).valid,false)
 assert.throws(()=>previewCopy(db,from,to,['a','a'],()=>slide),/중복/)
 db.close()
})
test('copy proof binds both projects, both revisions and ordered selected IDs',()=>{
 const previous=process.env.OPENPACKET_DATA,dir=mkdtempSync(join(tmpdir(),'copy-proof-'));process.env.OPENPACKET_DATA=dir
 try {const input={sourceProjectId:'source',sourceRevision:3,targetProjectId:'target',targetRevision:5,pageIds:['a','b']}
 const token=signCopyPreview(input);assert.equal(verifyCopyPreview(input,token),true)
 for(const change of [{sourceRevision:4},{targetRevision:6},{sourceProjectId:'other'},{targetProjectId:'other'},{pageIds:['b','a']},{pageIds:['a']}]) assert.equal(verifyCopyPreview({...input,...change},token),false)
 } finally {if(previous===undefined)delete process.env.OPENPACKET_DATA;else process.env.OPENPACKET_DATA=previous;rmSync(dir,{recursive:true,force:true})}
})
