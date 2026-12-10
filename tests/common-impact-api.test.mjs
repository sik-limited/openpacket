import { freezeSubmission } from '../src/lib/server/domains/history/freeze.ts'
import { command } from './commands.mjs'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createServer} from 'node:net'
import {once} from 'node:events'
import {setTimeout as delay} from 'node:timers/promises'
import {DatabaseSync} from 'node:sqlite'
test('common value impact API leaves project and history unchanged',async t=>{
 const finder=createServer().listen(0,'127.0.0.1');await once(finder,'listening');const {port}=finder.address();finder.close()
 const root=`http://127.0.0.1:${port}`,dir=await mkdtemp(join(tmpdir(),'common-impact-'))
 const server=spawn(process.execPath,['build'],{env:{...process.env,OPENPACKET_DATA:dir,OPENPACKET_SAMPLES:'off',ORIGIN:root,HOST:'127.0.0.1',PORT:String(port)},stdio:'ignore'})
 t.after(async()=>{server.kill('SIGKILL');await rm(dir,{recursive:true,force:true})})
 for(let i=0;i<100;i++){if((await fetch(root).catch(()=>null))?.ok)break;await delay(80)}
 const post=(name,args,status=200)=>command(root,name,args,status)
 let p=await post('create_project',{title:'impact'})
 p=await post('patch_page',{projectId:p.id,expectedRevision:p.revision,pageId:p.order[0],operations:[{op:'set',part:'html',text:'<span data-element-id="name" data-common-key="name">old</span>'}]})
 const id=p.order[0],version=p.pages[0].version
 p.commonValues={name:{value:'old',version:'1'}};p.slideGroups=[{id:'a',name:'A',order:[id]},{id:'b',name:'B',order:[id],overrides:{[id]:[{elementId:'name',sourceVersion:String(version),text:'custom'}]}}]
 const sql=new DatabaseSync(join(dir, 'default', 'portfolio.sqlite'))
 sql.prepare('UPDATE projects SET data=? WHERE id=?').run(JSON.stringify(p),p.id);sql.prepare('UPDATE history SET data=? WHERE project=? AND revision=?').run(JSON.stringify(p),p.id,p.revision)
 const saved = freezeSubmission(sql, {
   projectId: p.id, revision: p.revision, format: 'pdf', company: '', role: '', posting: '',
   snapshot: { pages: [{ id: id }] }, bytes: Buffer.from('test submission')
 })
 const before=sql.prepare('SELECT revision,data FROM projects WHERE id=?').get(p.id),hist=sql.prepare('SELECT count(*) AS n FROM history WHERE project=?').get(p.id).n
 const result=await post('preview_common_change',{projectId:p.id,revision:p.revision,key:'name',value:'new'})
 assert.deepEqual(result.results.map(item=>item.status),['affected','affected','masked']);assert.deepEqual(result.unchangedSubmissions,[saved.id])
 assert.deepEqual(sql.prepare('SELECT revision,data FROM projects WHERE id=?').get(p.id),before);assert.equal(sql.prepare('SELECT count(*) AS n FROM history WHERE project=?').get(p.id).n,hist)
 sql.close()
})
