import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'

export async function start(t, embeddings = false, settings = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'openpacket-gateway-'))
  const finder = createServer().listen(0, '127.0.0.1')
  await once(finder, 'listening')
  const { port } = finder.address()
  finder.close()
  const origin = 'http://127.0.0.1:' + port
  const inherited = { ...process.env }
  delete inherited.CODEX_THREAD_ID
  delete inherited.OPENPACKET_CONVERSATION_ID
  const env = {
    ...inherited,
    OPENPACKET_URL: origin,
    BODY_SIZE_LIMIT: '256M',
    OPENPACKET_DATA: join(dir, 'workspaces'),
    OPENPACKET_ADMIN_TOKEN: 'test-local-management',
    OPENPACKET_EDITOR_TOKEN: 'test-local-editor',
    OPENPACKET_SAMPLES: 'off',
    OPENPACKET_LLM: 'off',
    HOST: '127.0.0.1',
    PORT: String(port),
    ORIGIN: origin,
    ...settings
  }
  delete env.OPENPACKET_WORKSPACE
  delete env.OPENPACKET_EMBED_BINARY
  delete env.OPENPACKET_EMBED_MODEL
  if (embeddings) {
    env.OPENPACKET_EMBED_MODEL = 'fixture'
    env.OPENPACKET_EMBED_BINARY = join(dir, 'embed')
    await writeFile(
      env.OPENPACKET_EMBED_BINARY,
      `#!/usr/bin/env node
const fs=require('node:fs'), path=require('node:path')
const {texts}=JSON.parse(fs.readFileSync(0,'utf8'))
fs.appendFileSync(path.join(__dirname,'inputs'),JSON.stringify(texts)+'\\n')
if(texts[0]==='delay-query')fs.writeFileSync(path.join(__dirname,'started'),'')
setTimeout(()=>console.log(JSON.stringify({vectors:texts.map(()=>[1,0])})),texts[0]==='delay-query'?450:0)
`,
      { mode: 0o700 }
    )
  }
  const server = spawn(process.execPath, ['build'], { env, stdio: ['ignore', 'ignore', 'inherit'] })
  t.after(async () => {
    server.kill('SIGKILL')
    await rm(dir, { recursive: true, force: true })
  })
  for (let i = 0; i < 100; i++) {
    if ((await fetch(origin + '/api/commands').catch(() => null))?.ok) break
    await sleep(75)
  }
  async function call(name, args = {}, status = 200, management = false, requestId) {
    const response = await fetch(origin + '/api/execute', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer ' + (management ? env.OPENPACKET_ADMIN_TOKEN : env.OPENPACKET_EDITOR_TOKEN)
      },
      body: JSON.stringify({ name, args, requestId })
    })
    const result = await response.json()
    assert.equal(response.status, status, JSON.stringify(result).slice(0, 500))
    assert.equal(result.ok, status === 200)
    return result.ok ? result.data : result.error
  }
  return { call, origin, dir, env }
}
