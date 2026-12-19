import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { signExport, verifyExport } from '../src/lib/server/domains/history/export-proof.ts'
test('proof binds exact bytes, project, revision, format and order',()=>{
  const old=process.env.OPENPACKET_DATA, dir=mkdtempSync(join(tmpdir(),'export-proof-')); process.env.OPENPACKET_DATA=dir
  try { const input={projectId:'p',revision:1,format:'pdf',pageIds:['a','b'],bytes:Buffer.from('output')}; const proof=signExport(input)
    assert.equal(verifyExport(input,proof),true)
    for(const changed of [{...input,bytes:Buffer.from('other')},{...input,revision:2},{...input,pageIds:['b','a']},{...input,format:'zip'},{...input,projectId:'q'}]) assert.equal(verifyExport(changed,proof),false)
    assert.equal(verifyExport(input,'invalid'),false)
  } finally { if(old===undefined) delete process.env.OPENPACKET_DATA; else process.env.OPENPACKET_DATA=old; rmSync(dir,{recursive:true,force:true}) }
})
