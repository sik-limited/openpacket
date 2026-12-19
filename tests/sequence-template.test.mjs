import test from 'node:test'
import assert from 'node:assert/strict'
import { presentationContext, resolveTemplate } from '../src/lib/domains/sequences/template.ts'
import { resolveContent } from '../src/lib/domains/sequences/content.ts'
test('common values replace designated text only and preserve JS and original', () => {
  const html = '<p data-element-id="tag" data-common-key="contact">old</p><b>42</b><script>const x = "{{contact}}"</script>'
  const values = {contact:{value:'<a>&',version:'1'}}
  const context = presentationContext([{id:'p',title:'Page'}],'p')
  const result = resolveTemplate(html, values, context)
  assert.equal(result.html,'<p data-element-id="tag" data-common-key="contact">&lt;a&gt;&amp;</p><b>42</b><script>const x = "{{contact}}"</script>')
  assert.equal(resolveTemplate(html,{},context).issues[0].reason,'missing')
  assert.equal(html.includes('>old</p>'),true)
  assert.equal(resolveContent(result.html,'v1',[{elementId:'tag',sourceVersion:'v1',text:'other'}]).ok,true)
})
test('cover choice and single-page output use the full final order', () => {
  const pages = Array.from({length:12},(_,i)=>({id:String(i),title:`Page ${i}`,cover:i===0}))
  const context = presentationContext(pages,'11')
  assert.equal(context.pageNumber,'11'); assert.equal(context.totalPages,'11'); assert.equal(context.contents.length,11)
  const html = '<span data-template="page-number">old</span>/<span data-template="total-pages">old</span><span>2024</span>'
  assert.equal(resolveTemplate(html,{},context).html,'<span data-template="page-number">11</span>/<span data-template="total-pages">11</span><span>2024</span>')
  assert.equal(presentationContext(pages,'0').pageNumber,'')
  assert.equal(presentationContext(pages,'11',true).pageNumber,'12')
  assert.equal(presentationContext(pages,'11',true).totalPages,'12')
})
