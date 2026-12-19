import { command, download } from './commands.mjs'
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
import { PDFDocument, PDFName, PDFRawStream, PDFDict } from 'pdf-lib'
import { unzipSync } from 'fflate'
import { chromium } from 'playwright'
import { existsSync } from 'node:fs'

// Each slide has a different solid red channel; decoding the embedded JPEGs
// checks page order for these fixtures, not general semantic equivalence.
test('12-page PDF and image ZIP retain page order and honor actual byte budgets', {timeout:180000}, async t => {
  const finder=createServer().listen(0,'127.0.0.1');await once(finder,'listening');const {port}=finder.address();finder.close()
  const root=`http://127.0.0.1:${port}`,dir=await mkdtemp(join(tmpdir(),'export-twelve-'))
  const server=spawn(process.execPath,['build'],{env:{...process.env,OPENPACKET_DATA:dir,OPENPACKET_SAMPLES:'off',ORIGIN:root,HOST:'127.0.0.1',PORT:String(port)},stdio:'ignore'})
  const browser=await chromium.launch({channel:existsSync(chromium.executablePath())?'chromium':'chrome'})
  t.after(async()=>{await browser.close();server.kill('SIGKILL');await rm(dir,{recursive:true,force:true})})
  for(let i=0;i<100;i++){if((await fetch(root).catch(()=>null))?.ok)break;await delay(80)}
  const tool=(name,args)=>command(root,name,args)
  let p=await tool('create_project',{title:'12-page order'})
  const markup=i=>`<div style="position:fixed;inset:0;background:rgb(${i*20},40,50)"></div>`
  p=await tool('patch_page',{projectId:p.id,expectedRevision:p.revision,pageId:p.order[0],operations:[{op:'set',part:'html',text:markup(1)}]})
  for(let i=2;i<=12;i++) p=await tool('add_page',{projectId:p.id,expectedRevision:p.revision,title:`page ${i}`,html:markup(i)})
  const sql=new DatabaseSync(join(dir, 'default', 'portfolio.sqlite'))
  p.pages.forEach(page=>page.visibility='public')
  sql.prepare('UPDATE projects SET data=? WHERE id=?').run(JSON.stringify(p),p.id)
  sql.prepare('UPDATE history SET data=? WHERE project=? AND revision=?').run(JSON.stringify(p),p.id,p.revision)
  sql.close()
  async function exportFile(format,sizeLimit){
    const result=await command(root,'export_portfolio',{projectId:p.id,revision:p.revision,format,...(sizeLimit===undefined?{}:{sizeLimit})})
    return {bytes:await download(root,result.fileId),report:result.report}
  }
  const page=await browser.newPage()
  async function red(bytes,mime){return page.evaluate(async({encoded,mime})=>{
    const image=new Image();image.src=`data:${mime};base64,${encoded}`;await image.decode()
    const canvas=document.createElement('canvas');canvas.width=canvas.height=1
    const context=canvas.getContext('2d');context.drawImage(image,0,0,1,1);return context.getImageData(0,0,1,1).data[0]
  },{encoded:bytes.toString('base64'),mime})}
  async function assertPdf(bytes){
    const doc=await PDFDocument.load(bytes);assert.equal(doc.getPageCount(),12)
    for(const [i,pdfPage] of doc.getPages().entries()){
      const resources=pdfPage.node.Resources(),xobjects=resources.lookup(PDFName.of('XObject'),PDFDict)
      const refs=xobjects.values();assert.equal(refs.length,1)
      const image=doc.context.lookup(refs[0]);assert.ok(image instanceof PDFRawStream)
      assert.ok(Math.abs(await red(Buffer.from(image.contents),'image/jpeg')-(i+1)*20)<=3,`PDF page ${i+1} is out of order`)
    }
  }
  const pdf=await exportFile('pdf',10_000_000)
  assert.ok(pdf.bytes.length<=10_000_000);assert.equal(pdf.report.budget.fits,true)
  assert.equal(pdf.report.budget.size,pdf.bytes.length);assert.deepEqual(pdf.report.pageIds,p.order)
  await assertPdf(pdf.bytes)
  const images=await exportFile('png'),files=unzipSync(images.bytes)
  const expected=Array.from({length:12},(_,i)=>`${String(i+1).padStart(3,'0')}.png`)
  assert.deepEqual(Object.keys(files),expected);assert.deepEqual(images.report.pageIds,p.order)
  for(const [i,name] of expected.entries()) assert.ok(Math.abs(await red(Buffer.from(files[name]),'image/png')-(i+1)*20)<=1,`ZIP image ${name} is out of order`)
  const overflow=await exportFile('pdf',1)
  assert.equal(overflow.report.budget.fits,false);assert.equal(overflow.report.budget.overBy,overflow.bytes.length-1)
  assert.deepEqual(overflow.report.budget.setting,{scale:0.5,quality:45})
  await assertPdf(overflow.bytes)
})
