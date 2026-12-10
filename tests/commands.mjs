import assert from 'node:assert/strict'

const cookies = new Map()
async function editorSession(origin) {
  if (!cookies.has(origin)) {
    const response = await fetch(origin)
    const cookie = response.headers.getSetCookie().find((value) => value.startsWith('openpacket.local='))
    await response.body?.cancel()
    assert.ok(cookie, 'Expected a trusted local editor session')
    cookies.set(origin, cookie.split(';')[0])
  }
  return cookies.get(origin)
}

export async function command(origin, name, args = {}, status = 200, requestId) {
  const response = await fetch(origin + '/api/execute', {
    method: 'POST',
    headers: { cookie: await editorSession(origin), 'content-type': 'application/json' },
    body: JSON.stringify({ name, args, requestId })
  })
  const result = await response.json()
  assert.equal(response.status, status, JSON.stringify(result).slice(0, 600))
  assert.equal(result.ok, response.ok)
  return result.ok ? result.data : result.error
}

export async function upload(origin, bytes) {
  const response = await fetch(origin + '/api/files', {
    method: 'POST',
    headers: { cookie: await editorSession(origin), 'content-type': 'application/octet-stream' },
    body: bytes
  })
  assert.equal(response.status, 200)
  return (await response.json()).fileId
}

export async function download(origin, fileId) {
  const response = await fetch(origin + '/api/files/' + fileId, {
    headers: { cookie: await editorSession(origin) }
  })
  assert.equal(response.status, 200)
  return Buffer.from(await response.arrayBuffer())
}

export function isCommand(request, name) {
  return (
    request.method() === 'POST' &&
    new URL(request.url()).pathname === '/api/execute' &&
    request.postDataJSON().name === name
  )
}
