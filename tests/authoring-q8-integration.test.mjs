import { command, upload, download } from './commands.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, mkdir, writeFile, rm, cp } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

async function launch(home,data){
  const finder=createServer().listen(0,'127.0.0.1');await once(finder,'listening');const port=finder.address().port;finder.close();const origin=`http://127.0.0.1:${port}`
  const server=spawn(process.execPath,[join(process.cwd(),'build')],{cwd:join(home,'repo'),env:{...process.env,HOME:home,OPENPACKET_DATA:data,OPENPACKET_SAMPLES:'off',OPENPACKET_LLM:'off',PORT:String(port),ORIGIN:origin,HOST:'127.0.0.1'},stdio:'ignore'})
  for(let i=0;i<120;i++){if((await fetch(origin).catch(()=>null))?.ok)return {origin,server};await delay(100)}
  server.kill('SIGKILL');throw Error('서버를 시작하지 못했습니다.')
}
const call=(origin,name,args={},status=200)=>command(origin,name,args,status)
async function connect(origin,home){const client=new Client({name:'authoring-q8',version:'1'});await client.connect(new StdioClientTransport({command:process.execPath,args:['scripts/mcp.mjs'],env:{...process.env,OPENPACKET_URL:origin,HOME:home}}));return client}
async function stdio(client,name,args,ok=true){const result=await client.callTool({name,arguments:args});assert.equal(!!result.isError,!ok,JSON.stringify(result));return JSON.parse(result.content[0].text)}
async function web(page,name,args){return page.evaluate(({name,args})=>window.registered[name].execute(args),{name,args})}
async function initPage(browser,origin,id){const page=await browser.newPage();await page.addInitScript(()=>{window.registered={};Object.defineProperty(document,'modelContext',{value:{registerTool(tool){window.registered[tool.name]=tool}}})});await page.goto(`${origin}/p/${id}`);await page.waitForFunction(()=>!!window.registered.get_authoring_skill);return page}

test('Q8: project-scoped skills agree across both MCP paths and survive isolated backup',async()=>{
  const root=await mkdtemp(join(tmpdir(),'authoring-q8-')),home=join(root,'home-a'),emptyHome=join(root,'home-b'),data=join(root,'data-a'),data2=join(root,'data-b'),folder=join(data,'default/skills/q8-private'),file=join(folder,'SKILL.md')
  await mkdir(folder,{recursive:true});await mkdir(emptyHome,{recursive:true});await mkdir(data,{recursive:true});await mkdir(data2,{recursive:true})
  const secret='PRIVATE_SKILL_BODY_Q8_9147', updated='PRIVATE_SKILL_CHANGED_Q8_3741', skillId='repository:q8-private'
  const body=`---\nname: q8-private\ndescription: 사례 작성 지침\n---\n\n${secret}\n`, changed=body.replace(secret,updated)
  await cp('.agents/skills/portfolio-case-study',join(home,'repo/.agents/skills/portfolio-case-study'),{recursive:true})
  await mkdir(join(emptyHome,'repo'))
  await writeFile(file,body)
  let first,second,browser,client,client2
  try {
    first=await launch(home,data);const origin=first.origin
    let a=await call(origin,'create_project',{title:'포트폴리오 A'}),b=await call(origin,'create_project',{title:'포트폴리오 B'})
    const projectId=a.id, inherited=a.order[0]
    a=await call(origin,'add_page',{projectId,expectedRevision:a.revision,title:'표지'})
    a=await call(origin,'add_page',{projectId,expectedRevision:a.revision,title:'사용 안 함'})
    const cover=a.pages[1].id,disabled=a.pages[2].id, originalOrder=[...a.order]
    const sources=await Promise.all(a.pages.map(p=>call(origin,'get_page',{projectId,pageId:p.id})))
    a=await call(origin,'set_authoring_skill',{projectId,expectedRevision:a.revision,mode:'skill',skillId})
    a=await call(origin,'set_authoring_skill',{projectId,expectedRevision:a.revision,pageId:cover,mode:'skill',skillId:'repository:portfolio-case-study'})
    a=await call(origin,'set_authoring_skill',{projectId,expectedRevision:a.revision,pageId:disabled,mode:'none'})
    browser=await chromium.launch({channel:existsSync(chromium.executablePath())?'chromium':'chrome'});const page=await initPage(browser,origin,a.id);client=await connect(origin,home)
    const listed=await client.listTools();assert.ok(!listed.tools.some(t=>t.name==='set_authoring_skill'));assert.equal(await page.evaluate(()=>!!window.registered.set_authoring_skill),false)
    const getArgs={projectId,pageId:inherited}
    const read1=await stdio(client,'get_authoring_skill',getArgs), web1=await web(page,'get_authoring_skill',getArgs)
    assert.deepEqual(web1,read1);assert.equal(read1.skill.body,body);assert.equal(read1.mode,'inherit')
    const coverStd=await stdio(client,'get_authoring_skill',{projectId,pageId:cover}),coverWeb=await web(page,'get_authoring_skill',{projectId,pageId:cover});assert.deepEqual(coverWeb,coverStd);assert.equal(coverStd.skill.id,'repository:portfolio-case-study')
    const offStd=await stdio(client,'get_authoring_skill',{projectId,pageId:disabled}),offWeb=await web(page,'get_authoring_skill',{projectId,pageId:disabled});assert.deepEqual(offWeb,offStd);assert.equal(offStd.mode,'none');assert.equal(offStd.skill,null)
    const bArgs={projectId:b.id,skillId};await stdio(client,'get_authoring_skill',bArgs,false);assert.equal((await web(page,'get_authoring_skill',bArgs)).ok,false)
    assert.ok(!(await stdio(client,'list_authoring_skills',{projectId:b.id})).some(s=>s.id===skillId))
    await writeFile(file,changed)
    for(const result of [await stdio(client,'get_authoring_skill',getArgs),await web(page,'get_authoring_skill',getArgs)]){assert.equal(result.skill.body,body);assert.equal(result.skill.hash,read1.skill.hash);assert.equal(result.diskStatus,'changed')}
    let project=await stdio(client,'get_project',{projectId});assert.doesNotMatch(JSON.stringify(project),new RegExp(secret+'|'+updated));assert.ok(!JSON.stringify(project).includes(home))
    assert.deepEqual(project.order,originalOrder);for(let i=0;i<sources.length;i++){const now=await call(origin,'get_page',{projectId,pageId:sources[i].id});assert.equal(now.version,sources[i].version);assert.equal(now.html,sources[i].html)}
    a=await call(origin,'set_page_visibility',{projectId,expectedRevision:project.revision,pageId:inherited,visibility:'public'})
    const result=await call(origin,'export_portfolio',{projectId,revision:a.revision,format:'pdf',pageId:inherited}),bytes=await download(origin,result.fileId)
    assert.ok(!bytes.includes(Buffer.from(secret)));assert.ok(!bytes.includes(Buffer.from(updated)));assert.ok(!bytes.includes(Buffer.from(home)));assert.doesNotMatch(JSON.stringify(result.report),new RegExp(secret+'|'+updated));assert.ok(!JSON.stringify(result.report).includes(home))
    const backupRef=await call(origin,'create_backup',{projectId}),backup=await download(origin,backupRef.fileId)
    a=await call(origin,'set_authoring_skill',{projectId,expectedRevision:a.revision,mode:'none'})
    await stdio(client,'get_authoring_skill',{projectId,skillId},false);assert.equal((await web(page,'get_authoring_skill',{projectId,skillId})).ok,false)
    assert.ok(!(await stdio(client,'list_authoring_skills',{projectId})).some(s=>s.id===skillId))
    await rm(file);second=await launch(emptyHome,data2)
    const copied=await call(second.origin,'restore_backup',{fileId:await upload(second.origin,backup)});assert.notEqual(copied.projectId,projectId)
    client2=await connect(second.origin,emptyHome);const restored=await stdio(client2,'get_authoring_skill',{projectId:copied.projectId});assert.equal(restored.skill.body,body);assert.equal(restored.skill.hash,read1.skill.hash);assert.equal(restored.diskStatus,'missing')
    const restoredProject=await stdio(client2,'get_project',{projectId:copied.projectId});assert.ok(!JSON.stringify(restoredProject).includes(secret));assert.ok(!JSON.stringify(restoredProject).includes(home))
    const restoredPage=await initPage(browser,second.origin,copied.projectId);const restoredWeb=await web(restoredPage,'get_authoring_skill',{projectId:copied.projectId});assert.deepEqual(restoredWeb,restored);await restoredPage.close();await page.close()
  } finally {await client2?.close();await client?.close();await browser?.close();second?.server.kill('SIGKILL');first?.server.kill('SIGKILL');await rm(root,{recursive:true,force:true})}
})
