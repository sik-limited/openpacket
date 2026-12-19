import { freezeSubmission } from '../src/lib/server/domains/history/freeze.ts'
import { command } from './commands.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { DatabaseSync } from 'node:sqlite'

test('impact API compares presentations without changing the project', async t => {
  const finder = createServer().listen(0, '127.0.0.1'); await once(finder,'listening'); const {port}=finder.address(); finder.close()
  const root=`http://127.0.0.1:${port}`, dir=await mkdtemp(join(tmpdir(),'impact-test-'))
  const server=spawn(process.execPath,['build'],{env:{...process.env,OPENPACKET_DATA:dir,OPENPACKET_SAMPLES:'off',ORIGIN:root,HOST:'127.0.0.1',PORT:String(port)},stdio:'ignore'})
  t.after(async()=>{server.kill('SIGKILL'); await rm(dir,{recursive:true,force:true})})
  for(let i=0;i<100;i++){if((await fetch(root).catch(()=>null))?.ok)break;await delay(80)}
  const tool=(name,args)=>command(root,name,args)
  let p=await tool('create_project',{title:'영향'})
  p=await tool('patch_page',{projectId:p.id,expectedRevision:p.revision,pageId:p.order[0],operations:[{op:'set',part:'html',text:'<h1 data-element-id="headline">before</h1>'}]})
  const pageId=p.order[0], version=p.pages[0].version, sql=new DatabaseSync(join(dir, 'default', 'portfolio.sqlite'))
  p.slideGroups=[{id:'a',name:'A',job:'',order:[pageId]},{id:'b',name:'B',job:'',order:[pageId],overrides:{[pageId]:[{elementId:'headline',sourceVersion:String(version),text:'custom'}]}},{id:'c',name:'C',job:'',order:[pageId]}]
  sql.prepare('UPDATE projects SET data=? WHERE id=?').run(JSON.stringify(p),p.id)
  sql.prepare('UPDATE history SET data=? WHERE project=? AND revision=?').run(JSON.stringify(p),p.id,p.revision)
  const saved = freezeSubmission(sql, {
   projectId: p.id, revision: p.revision, format: 'pdf', company: '', role: '', posting: '',
   snapshot: { pages: [{ id: pageId }] }, bytes: Buffer.from('test submission')
 })
  const before=sql.prepare('SELECT revision,data FROM projects WHERE id=?').get(p.id)
  const inspect=(elementId,text)=>command(root,'preview_source_change',{projectId:p.id,revision:p.revision,pageId,elementId,text})
  const result=await inspect('headline','after')
  assert.deepEqual(result.results.filter(x=>x.id).map(x=>x.status),['affected','masked','affected'])
  assert.deepEqual(result.unchangedSubmissions,[saved.id])
  assert.ok((await inspect('missing','after')).results.every(x=>x.status==='conflict'))
  const after=sql.prepare('SELECT revision,data FROM projects WHERE id=?').get(p.id)
  assert.deepEqual(after,before)
  sql.close()
})
