import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sourceChangeImpact } from '../src/lib/server/domains/review/source-impact.ts'

test('impact rejects duplicate targets and reports stale overrides as conflicts', () => {
  const project={id:'p',revision:3,pages:[{id:'a',version:1}],order:['a'],slideGroups:[{id:'s',name:'S',order:['a'],overrides:{a:[{elementId:'e',sourceVersion:'2',text:'override'}]}}]}
  const source={title:'x',notes:'',css:'',js:'',html:'<b data-element-id="e">a</b>'}
  const stale=sourceChangeImpact(project,'a',source,'e','new',[])
  assert.equal(stale.results.find(x=>x.id==='s').status,'conflict')
  assert.match(stale.results.find(x=>x.id==='s').reasons[0],/stale/)
  const duplicate=sourceChangeImpact(project,'a',{...source,html:source.html+source.html},'e','new',[])
  assert.ok(duplicate.results.every(x=>x.status==='conflict'))
  assert.match(duplicate.results[0].reasons[0],/ambiguous/)
})
