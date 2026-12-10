import './korean-locale.mjs'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,writeFileSync,symlinkSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {existsSync} from 'node:fs'
import {chromium} from 'playwright'
import {prepareImport} from '../src/lib/server/domains/library/import-pages.ts'
import {assetMime} from '../src/lib/server/domains/library/assets.ts'
import {referencedAssetHashes} from '../src/lib/domains/library/asset-references.ts'
import {hydrateWithAssets} from '../src/lib/server/domains/library/hydrate-assets.ts'
import {frame} from '../src/lib/render.ts'
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/a6cAAAAASUVORK5CYII=','base64')

test('relative stylesheets resolve equal URL names against each stylesheet folder and render in sandbox',async()=>{
  const root=mkdtempSync(join(tmpdir(),'import-css-'));let browser,server
  try {
    mkdirSync(join(root,'one'));mkdirSync(join(root,'two'));writeFileSync(join(root,'one','icon.png'),png);writeFileSync(join(root,'two','icon.png'),Buffer.concat([png,Buffer.from([0])]))
    writeFileSync(join(root,'one','style.css'),'.one { color: rgb(12, 34, 56); background-image: url(icon.png) }')
    writeFileSync(join(root,'two','style.css'),'.two { background-image: url(icon.png) }')
    const inline=`data:image/png;base64,${png.toString('base64')}`
    writeFileSync(join(root,'slide.html'),`<html><head><link rel="stylesheet" href="one/style.css"><link rel="stylesheet" href="two/style.css"></head><body><p class="one">내용</p><div class="two"></div><img id="data-image" src="${inline}"><img id="local-image" src="one/icon.png"></body></html>`)
    const result=prepareImport({root,files:[{path:'slide.html'}]});assert.equal(result.valid,true,JSON.stringify(result.failures));assert.equal(result.assets.length,2)
    const materialized=result.pages[0],refs=referencedAssetHashes(materialized)
    assert.equal(refs.length,2);assert.equal(new Set(refs).size,2);assert.ok(!materialized.html.includes(inline));assert.equal(materialized.html.match(/asset:\/\//g).length,2);assert.doesNotMatch(materialized.html,/<link/i)
    const hydrated=hydrateWithAssets(materialized,result.assets.map(asset=>({...asset,mime:assetMime(asset.bytes)})))
    browser=await chromium.launch({channel:existsSync(chromium.executablePath())?'chromium':'chrome'});const tab=await browser.newPage()
    server=createServer((_req,res)=>{res.writeHead(200,{'content-type':'text/html'});res.end('<iframe sandbox="allow-scripts" title="slide"></iframe>')}).listen(0,'127.0.0.1');await once(server,'listening');await tab.goto(`http://127.0.0.1:${server.address().port}`); await tab.locator('iframe').evaluate((iframe,srcdoc)=>{iframe.srcdoc=srcdoc},frame(hydrated))
    const child=tab.frameLocator('iframe');await child.locator('#local-image').waitFor()
    const values=await child.locator('body').evaluate(async(body)=>{await Promise.all([...body.querySelectorAll('img')].map(img=>img.decode()));return {color:getComputedStyle(body.querySelector('.one')).color,one:getComputedStyle(body.querySelector('.one')).backgroundImage,two:getComputedStyle(body.querySelector('.two')).backgroundImage,images:[...body.querySelectorAll('img')].map(img=>img.naturalWidth)}})
    assert.equal(values.color,'rgb(12, 34, 56)');assert.notEqual(values.one,values.two);assert.match(values.one,/data:image\/png/);assert.deepEqual(values.images,[1,1])
  }finally{await browser?.close();server?.close();rmSync(root,{recursive:true,force:true})}
})
test('scripts, network paths, unsafe data and symlinks are rejected per file without partial success',()=>{
  const outer=mkdtempSync(join(tmpdir(),'import-css-security-')),root=join(outer,'root')
  try {
    mkdirSync(root);writeFileSync(join(root,'inside.css'),'p{color:red}');symlinkSync(join(root,'inside.css'),join(root,'alias.css'))
    const fixtures={script:'<script>document.body.textContent="x"</script>',external:'<link rel="stylesheet" href="https://example.com/x.css">',escape:'<link rel="stylesheet" href="../x.css">',link:'<link rel="stylesheet" href="alias.css">',invalid:'<img src="data:image/svg+xml;base64,PHN2Zz4=">',good:'<p>허용</p>'}
    for(const [name,body] of Object.entries(fixtures))writeFileSync(join(root,name+'.html'),body)
    const result=prepareImport({root,files:Object.keys(fixtures).map(name=>({path:name+'.html'}))})
    assert.equal(result.valid,false);assert.equal(result.expectedCount,1);assert.equal(result.failures.length,5)
    assert.match(result.failures.find(f=>f.path==='script.html').message,/script/);assert.match(result.failures.find(f=>f.path==='link.html').message,/심볼릭/)
  } finally {rmSync(outer,{recursive:true,force:true})}
})
