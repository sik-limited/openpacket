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

test('preflight distinguishes nested text and decoration clipping from normal layout',{timeout:60000},async t=>{
  const finder=createServer().listen(0,'127.0.0.1');await once(finder,'listening');const {port}=finder.address();finder.close()
  const root=`http://127.0.0.1:${port}`,dir=await mkdtemp(join(tmpdir(),'clip-api-'))
  const server=spawn(process.execPath,['build'],{env:{...process.env,OPENPACKET_DATA:dir,OPENPACKET_SAMPLES:'off',ORIGIN:root,HOST:'127.0.0.1',PORT:String(port)},stdio:'ignore'})
  t.after(async()=>{server.kill('SIGKILL');await rm(dir,{recursive:true,force:true})})
  for(let i=0;i<100;i++){if((await fetch(root).catch(()=>null))?.ok)break;await delay(80)}
  const post=(name,args,status=200)=>command(root,name,args,status)
  const tool=(name,args)=>command(root,name,args)
  let p=await tool('create_project',{title:'clipping'})
  p=await tool('patch_page',{projectId:p.id,expectedRevision:p.revision,pageId:p.order[0],operations:[{op:'set',part:'html',text:'<div style="width:400px;overflow:hidden"><span>Normal text</span></div>'}]})
  p=await tool('add_page',{projectId:p.id,expectedRevision:p.revision,title:'Text',html:'<div style="width:30px;height:40px;overflow:hidden;white-space:nowrap"><span>Long body text clipped inside</span></div>'})
  p=await tool('add_page',{projectId:p.id,expectedRevision:p.revision,title:'Decoration',html:'<div style="width:30px;height:30px;overflow:clip"><div style="width:100px;height:20px;background:red"></div></div>'})
  for(const id of p.order)p=await tool('set_page_visibility',{projectId:p.id,expectedRevision:p.revision,pageId:id,visibility:'public'})
  const output=await post('export_portfolio',{projectId:p.id,revision:p.revision,format:'pdf'})
  const issues=output.report.issues
  assert.ok(!issues.some(issue=>issue.pageId===p.order[0] && ['body-clipped','decoration-clipped'].includes(issue.code)))
  assert.ok(issues.some(issue=>issue.pageId===p.order[1] && issue.code==='body-clipped'))
  assert.ok(issues.some(issue=>issue.pageId===p.order[2] && issue.code==='decoration-clipped'))
})

test('a scaled export keeps the full page width and height',{timeout:60000},async t=>{
  const finder=createServer().listen(0,'127.0.0.1');await once(finder,'listening');const {port}=finder.address();finder.close()
  const root=`http://127.0.0.1:${port}`,dir=await mkdtemp(join(tmpdir(),'clip-scale-'))
  const server=spawn(process.execPath,['build'],{env:{...process.env,OPENPACKET_DATA:dir,OPENPACKET_SAMPLES:'off',ORIGIN:root,HOST:'127.0.0.1',PORT:String(port)},stdio:'ignore'})
  t.after(async()=>{server.kill('SIGKILL');await rm(dir,{recursive:true,force:true})})
  for(let i=0;i<100;i++){if((await fetch(root).catch(()=>null))?.ok)break;await delay(80)}
  const tool=(name,args)=>command(root,name,args)
  let p=await tool('create_project',{title:'scaled export'})
  const {width,height}=p.pageSize
  // Fixed-position text near the bottom-right corner sits outside a viewport shrunk by the scale.
  p=await tool('patch_page',{projectId:p.id,expectedRevision:p.revision,pageId:p.order[0],operations:[{op:'set',part:'html',text:`<div style="position:absolute;left:${width-240}px;top:${height-60}px;white-space:nowrap">Bottom right</div>`}]})
  p=await tool('set_page_visibility',{projectId:p.id,expectedRevision:p.revision,pageId:p.order[0],visibility:'public'})
  for(const scale of [1,1.5,2]){
    const output=await tool('export_portfolio',{projectId:p.id,revision:p.revision,format:'pdf',scale})
    assert.ok(!output.report.issues.some(issue=>issue.code==='body-clipped'),`scale ${scale} clipped the page`)
  }
})
