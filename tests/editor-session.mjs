import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright'
import { command } from './commands.mjs'

export async function openEditor(t, build = 'build') {
  const directory = await mkdtemp(join(tmpdir(), 'openpacket-editor-'))
  const finder = createServer().listen(0, '127.0.0.1')
  await once(finder, 'listening')
  const { port } = finder.address()
  await new Promise((resolve) => finder.close(resolve))
  const origin = `http://127.0.0.1:${port}`
  const server = spawn(process.execPath, [build], {
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      ORIGIN: origin,
      BODY_SIZE_LIMIT: '256M',
      OPENPACKET_DATA: directory,
      OPENPACKET_SAMPLES: 'off'
    },
    stdio: 'ignore'
  })
  let browser
  t.after(async () => {
    await browser?.close()
    // Give Playwright's server-side renderer time to shut down with its parent.
    // Killing Node outright leaves its detached Chrome process running on macOS.
    if (server.exitCode === null && server.signalCode === null) {
      const exited = once(server, 'exit')
      server.kill('SIGTERM')
      const force = setTimeout(() => server.kill('SIGKILL'), 2500)
      try {
        await exited
      } finally {
        clearTimeout(force)
      }
    }
    await rm(directory, { recursive: true, force: true })
  })
  for (let attempt = 0; attempt < 100; attempt++) {
    if ((await fetch(origin).catch(() => null))?.ok) break
    await delay(80)
  }
  const call = (name, args) => command(origin, name, args)
  assert.equal((await call('create_project', { title: 'Landscape example' })).type, 'portfolio')

  browser = await chromium.launch({ channel: existsSync(chromium.executablePath()) ? 'chromium' : 'chrome' })
  const context = await browser.newContext({ locale: 'en-US', viewport: { width: 1420, height: 900 } })
  const page = await context.newPage()
  return { page, call, origin, directory: join(directory, 'default'), root: directory }
}

// The server-rendered toolbar is visible before Svelte has attached its event handlers.
export async function visitProject(page, origin, id) {
  await page.goto(origin + '/p/' + id)
  await page.waitForFunction(() => document.querySelector('main canvas')?.width > 300)
}
