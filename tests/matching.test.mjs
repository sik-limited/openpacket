import test from 'node:test'
import assert from 'node:assert/strict'
import { extractRequirements, coverage, planOrder, replacement, evidenceStage } from '../src/lib/domains/matching/recommend.ts'
const rules = { required: [], excluded: [], fixed: [] }
test('extracts requirements at the end and distinguishes missing, elsewhere and included', () => {
  const job = '주요 업무\n- 구축\n' + '설명\n'.repeat(500) + '필수 요건\n- React 경험'
  const req = extractRequirements(job).at(-1)
  assert.equal(job.slice(req.start, req.end), 'React 경험')
  const evidence = [{ requirementId: req.id, pageId: 'b', quote: 'React 구현', visibility: 'public', pageVisibility: 'public' }]
  assert.equal(coverage([req], evidence, ['a'])[0].status, 'elsewhere')
  assert.equal(coverage([req], evidence, ['b'])[0].status, 'included')
  assert.equal(coverage([req], [{ ...evidence[0], visibility: 'internal' }], ['b'])[0].status, 'insufficient')
})
test('planning honors required and fixed slots and returns original on impossible limits', () => {
  const candidates = Array.from({length:240}, (_,i) => ({ id: String(i), score: 240-i }))
  const mandatory = candidates.slice(0,25).map((c) => c.id)
  const result = planOrder(['old'], candidates, 25, { ...rules, required: mandatory, fixed: [{ pageId: '24', position: 6 }] })
  assert.equal(result.ok, true); assert.equal(result.order.length, 25); assert.equal(result.order[6], '24')
  const failure = planOrder(['old'], candidates, 25, { ...rules, required: candidates.slice(0,26).map((c) => c.id) })
  assert.equal(failure.ok, false); assert.equal(failure.minimum, 26); assert.deepEqual(failure.order, ['old'])
})
test('replacement preserves the other eleven positions and respects fixed pages', () => {
  const current = Array.from({length:12}, (_,i) => String(i))
  const candidate = [{ id:'new', score:1 }]
  const result = replacement(current, '6', candidate, rules, [])
  assert.equal(result.ok,true); assert.deepEqual(result.options[0].order, current.map((id) => id === '6' ? 'new' : id))
  assert.equal(replacement(current, '6', candidate, { ...rules, fixed:[{ pageId:'6', position:6 }] }, []).ok, false)
})
test('orders prerequisite before dependent with a fixed position and rejects missing or cyclic prerequisites', () => {
  const candidates = [
    { id:'outcome', score:10, stage:'outcome' },
    { id:'problem', score:9, stage:'problem' },
    { id:'decision', score:8, stage:'decision' }
  ]
  const chain = [{ before:'problem', after:'decision' }, { before:'decision', after:'outcome' }]
  const input = { ...rules, fixed:[{ pageId:'outcome', position:2 }], precedes:chain }
  const original = structuredClone(input)
  const result = planOrder(['previous'], candidates, 3, input)
  assert.deepEqual(result.order, ['problem', 'decision', 'outcome'])
  assert.deepEqual(input, original)
  const missing = planOrder(['previous'], candidates.slice(0,1), 1, { ...rules, precedes:chain })
  assert.equal(missing.ok, false); assert.deepEqual(missing.order, ['previous'])
  const cycle = planOrder(['previous'], candidates, 3, { ...rules, precedes:[...chain, { before:'outcome', after:'problem' }] })
  assert.equal(cycle.ok, false); assert.deepEqual(cycle.order, ['previous'])
})
test('replacement distinguishes slide evidence changes from presentation coverage',()=>{
 const ev=(pageId,requirementId)=>({pageId,requirementId,quote:'source',visibility:'public',pageVisibility:'public'})
 const result=replacement(['a','b'],'b',[{id:'c',score:1}],rules,[ev('a','r'),ev('b','r'),ev('c','s')])
 assert.equal(result.ok,true);assert.deepEqual(result.options[0].lost,[]);assert.deepEqual(result.options[0].pageLost,['r']);assert.deepEqual(result.options[0].gained,['s'])
})
test('selection includes prerequisites, satisfies deadlines, suppresses duplicate outcomes and reports impossible rules',()=>{
 const candidates=Array.from({length:240},(_,i)=>({id:String(i),score:240-i}))
 candidates[0].evidenceIds=['outcome'];candidates[1].evidenceIds=['outcome'];candidates[2].evidenceIds=['different']
 let result=planOrder([],candidates,2,rules)
 assert.equal(result.ok,true);assert.ok(result.order.includes('0'));assert.ok(result.order.includes('2'));assert.ok(!result.order.includes('1'))
 result=planOrder([],candidates,3,{...rules,required:['5'],fixed:[{pageId:'5',position:2}],precedes:[{before:'4',after:'5'},{before:'3',after:'4'}]})
 assert.deepEqual(result.order,['3','4','5'])
 assert.equal(planOrder(['old'],candidates,2,{...rules,required:['5'],fixed:[{pageId:'5',position:1}],precedes:[{before:'4',after:'5'},{before:'3',after:'4'}]}).ok,false)
})

test('verified case, decision and outcome stages order the narrative',()=>{
 const candidates=[{id:'outcome',score:10,stage:evidenceStage(['outcome'])},{id:'decision',score:5,stage:evidenceStage(['decision'])},{id:'problem',score:1,stage:evidenceStage(['case'])}]
 assert.equal(evidenceStage(['technology']),undefined)
 assert.deepEqual(planOrder([],candidates,3,rules).order,['problem','decision','outcome'])
})
