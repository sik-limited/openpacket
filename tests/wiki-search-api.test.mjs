import { command } from './commands.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile, chmod } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'

async function start(t, mode) {
  const dir=await mkdtemp(join(tmpdir(),'wiki-api-'))
  const model=join(dir,'mock-embedding')
  await writeFile(model,`#!/usr/bin/env node\nlet input=''; process.stdin.setEncoding('utf8'); process.stdin.on('data', x => input += x); process.stdin.on('end', () => { ${mode === 'fail' ? 'process.exit(1)' : `const {texts}=JSON.parse(input); const vectors=texts.map(s=>/solar|photovoltaic|renewable/i.test(s)?[1,0]:[0,1]); process.stdout.write(JSON.stringify({vectors}))`} });\n`)
  await chmod(model,0o700)
  const finder=createServer().listen(0,'127.0.0.1');await once(finder,'listening');const {port}=finder.address();finder.close()
  const root=`http://127.0.0.1:${port}`
  const env={...process.env,OPENPACKET_DATA:join(dir,'workspaces'),OPENPACKET_SAMPLES:'off',OPENPACKET_LLM:'off',ORIGIN:root,HOST:'127.0.0.1',PORT:String(port)}
  delete env.OPENPACKET_EMBED_BINARY;delete env.OPENPACKET_EMBED_MODEL
  if(mode!=='unset'){env.OPENPACKET_EMBED_BINARY=model;env.OPENPACKET_EMBED_MODEL='test-model'}
  const server=spawn(process.execPath,['build'],{env,stdio:'ignore'})
  t.after(async()=>{server.kill('SIGKILL');await rm(dir,{recursive:true,force:true})})
  let ready=false
  for(let i=0;i<100;i++){if((await fetch(root).catch(()=>null))?.ok){ready=true;break}await delay(80)}
  assert.ok(ready,'server started')
  const tool = (...args) => command(root, ...args)
  let first=await tool('create_project',{title:'First'})
  first=await tool('patch_page',{projectId:first.id,expectedRevision:first.revision,pageId:first.order[0],title:'Panel',operations:[{op:'set',part:'html',text:'<p>solar photovoltaic installation</p>'}]})
  first=await tool('add_page',{projectId:first.id,expectedRevision:first.revision,title:'Cooking',html:'<p>bread and butter</p>'})
  let second=await tool('create_project',{title:'Second'})
  second=await tool('patch_page',{projectId:second.id,expectedRevision:second.revision,pageId:second.order[0],title:'Private other project',operations:[{op:'set',part:'html',text:'<p>solar photovoltaic other project</p>'}]})
  return {first,second,search:(projectId,query)=>tool('search_memory',{projectId,query,scope:'editor',limit:10})}
}

test('local model finds semantically related wording and keeps projects isolated',async t=>{
  const {first,second,search}=await start(t,'ok')
  const a=await search(first.id,'renewable energy')
  assert.equal(a.engine,'local-embedding');assert.equal(a.modelId,'test-model')
  assert.equal(a.hits[0].id,first.order[0]);assert.ok(!a.hits.some(x=>x.id===second.order[0]))
  const b=await search(second.id,'renewable energy')
  assert.equal(b.engine,'local-embedding');assert.equal(b.hits[0].id,second.order[0])
  assert.ok(!b.hits.some(x=>first.pages.some(page=>page.id===x.id)))
  const aAgain=await search(first.id,'renewable energy')
  assert.equal(aAgain.hits[0].id,first.order[0]);assert.ok(!aAgain.hits.some(x=>x.id===second.order[0]))
})
for(const mode of ['fail','unset']) test(`${mode} model uses lexical fallback`,async t=>{
  const {first,second,search}=await start(t,mode)
  const result=await search(first.id,'solar')
  assert.equal(result.engine,'lexical');assert.ok(result.hits.some(x=>x.id===first.order[0]));assert.ok(!result.hits.some(x=>x.id===second.order[0]))
})
