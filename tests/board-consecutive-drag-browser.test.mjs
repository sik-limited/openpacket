import { command, isCommand } from './commands.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp,rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'

test('consecutive ten-card drags retain final position across delayed response and SSE',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'board-consecutive-')),finder=createServer().listen(0,'127.0.0.1');await once(finder,'listening');const port=finder.address().port;finder.close();const origin=`http://127.0.0.1:${port}`
  const server=spawn(process.execPath,['build'],{env:{...process.env,PORT:String(port),ORIGIN:origin,HOST:'127.0.0.1',OPENPACKET_DATA:dir,OPENPACKET_SAMPLES:'off',OPENPACKET_LLM:'off'},stdio:'ignore'});let browser
  const releaseFirst = Promise.withResolvers()
  try {
    for(let i=0;i<100;i++){if((await fetch(origin).catch(()=>null))?.ok)break;await delay(100)}
    const call = (...args) => command(origin, ...args)
    let p=await call('create_project',{title:'연속 드래그'}),projectId=p.id
    for(let i=1;i<10;i++)p=await call('add_page',{projectId,expectedRevision:p.revision,title:`장 ${i}`})
    const original=p.pages.map(({id,x,y})=>({id,x,y})), order=[...p.order], revision=p.revision
    browser=await chromium.launch({channel:existsSync(chromium.executablePath())?'chromium':'chrome'});const page=await browser.newPage({ locale: 'ko-KR', viewport:{width:1300,height:900}})
    await page.addInitScript(()=>{
      window.dragTrace={record:false,current:null,frames:[],events:0}
      const NativeEventSource=window.EventSource
      window.EventSource=class extends NativeEventSource { constructor(...args){super(...args);this.addEventListener('message',()=>window.dragTrace.events++)} }
      const set=CanvasRenderingContext2D.prototype.setTransform,stroke=CanvasRenderingContext2D.prototype.strokeRect
      CanvasRenderingContext2D.prototype.setTransform=function(...args){if(this.canvas.getAttribute('aria-label')==='슬라이드 대지'){if(window.dragTrace.record && window.dragTrace.current)window.dragTrace.frames.push(window.dragTrace.current);window.dragTrace.current=null}return set.apply(this,args)}
      CanvasRenderingContext2D.prototype.strokeRect=function(...args){if(this.canvas.getAttribute('aria-label')==='슬라이드 대지'&&args[2]===294&&this.strokeStyle==='#161719'){const m=this.getTransform();window.dragTrace.current={x:m.e,y:m.f}}return stroke.apply(this,args)}
    })
    let resolveFirst;const firstFetched=new Promise(resolve=>{resolveFirst=resolve});let requests=0,firstRelease=0,secondStart=0
    await page.route('**/api/execute', async (route) => {
    if (!isCommand(route.request(), 'move_pages')) return route.continue()
      requests++;const number=requests
      if(number===1){const response=await route.fetch();resolveFirst();await releaseFirst.promise;firstRelease=performance.now();await route.fulfill({response})}
      else {secondStart=performance.now();await route.fulfill({response: await route.fetch()})}
    })
    await page.goto(`${origin}/p/${projectId}`);await page.waitForFunction(()=>document.querySelector('canvas')?.width>300);await page.locator('.tile').first().click({modifiers:['Shift']});await page.getByRole('button',{name:'전체 선택',exact:true}).click();await page.getByText('10장 선택',{exact:true}).waitFor();await page.getByRole('button',{name:'전체 맞춤'}).click();await page.evaluate(async()=>{await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame)})
    const box=await page.locator('canvas').boundingBox(),w=294,h=w*9/16,z=Math.min(1.2,(box.width-72)/(3*372+w),(box.height-105)/(2*238+h+36))
    const x=box.x+(box.width-(3*372+w)*z)/2+100*z,y=box.y+(box.height-36-(2*238+h-36)*z)/2+80*z
    await page.waitForFunction(() => window.dragTrace.events > 0)
    const eventsBefore=await page.evaluate(()=>window.dragTrace.events)
    await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+40,y+22,{steps:3});await page.mouse.up();await Promise.race([firstFetched,delay(4000).then(()=>{throw Error('첫 이동 요청 없음')})])
    await page.mouse.move(x+40,y+22);await page.mouse.down();await page.mouse.move(x+75,y+43,{steps:3})
    await page.evaluate(async()=>{await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame);window.dragTrace.frames=[];window.dragTrace.record=true})
    const baseline=await page.evaluate(()=>window.dragTrace.current);assert.ok(baseline,'두 번째 드래그 화면 위치를 읽어야 합니다')
    const secondResponse=page.waitForResponse(r=>isCommand(r.request(), 'move_pages')&&r.request().postDataJSON().args.expectedRevision===revision+1&&r.ok(),{timeout:10000})
    await page.mouse.up()
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    assert.equal(requests, 1, '두 번째 쓰기는 첫 응답을 기다려야 합니다')
    const secondDrop = performance.now()
    releaseFirst.resolve()
    await secondResponse
    await page.waitForFunction((before) => window.dragTrace.events > before, eventsBefore)
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    const trace=await page.evaluate(()=>window.dragTrace.frames);assert.ok(trace.length>=1,'저장 응답 동안 화면 프레임을 관찰해야 합니다')
    for(const point of trace)assert.ok(Math.abs(point.x-baseline.x)<=1&&Math.abs(point.y-baseline.y)<=1,`카드가 이전 좌표로 튐: ${JSON.stringify({baseline,point,trace})}`)
    assert.ok(await page.evaluate((before)=>window.dragTrace.events>before,eventsBefore),'SSE 갱신을 관찰해야 합니다')
    assert.ok(secondDrop<firstRelease,'두 번째 드롭은 첫 응답 전달 전에 완료되어야 합니다')
    assert.equal(requests,2);assert.ok(secondStart>=firstRelease,'두 번째 쓰기는 첫 응답 후 전송되어야 합니다')
    p=await call('get_project',{projectId});assert.equal(p.revision,revision+2);assert.deepEqual(p.order,order)
    const dx=p.pages[0].x-original[0].x,dy=p.pages[0].y-original[0].y;assert.ok(dx!==0&&dy!==0)
    assert.deepEqual(p.pages.map(({id,x,y})=>({id,x,y})),original.map(card=>({...card,x:card.x+dx,y:card.y+dy})))
    const history=(await call('history',{projectId})).filter(item=>item.revision>revision);assert.equal(history.length,2);assert.deepEqual(history.map(item=>item.revision).sort((a,b)=>a-b),[revision+1,revision+2])
    await page.reload();await page.waitForFunction(()=>document.querySelector('canvas')?.width>0);const reloaded=await call('get_project',{projectId});assert.deepEqual(reloaded.pages.map(({id,x,y})=>({id,x,y})),p.pages.map(({id,x,y})=>({id,x,y})));assert.deepEqual(reloaded.order,order)
  } finally {releaseFirst.resolve();await browser?.close();server.kill('SIGKILL');await rm(dir,{recursive:true,force:true})}
})
