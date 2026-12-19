import { EventEmitter } from 'node:events'
import { lstatSync, readdirSync, watch } from 'node:fs'
import { join, sep } from 'node:path'

// The absolute skill directory is the channel. A successful local write is observable even
// while the OS is still starting a directory watch, or when macOS coalesces its events.
const writes = new EventEmitter().setMaxListeners(0)

export function announceSkillWrite(root: string, scopeChanged = false) {
  writes.emit(root, scopeChanged)
}

function snapshot(root: string) {
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map(({ name }) => {
      const file = lstatSync(join(root, name, 'SKILL.md'), { bigint: true, throwIfNoEntry: false })
      return file?.isFile() ? [name, file.ino, file.size, file.mtimeNs].join(':') : ''
    })
    .filter(Boolean)
    .sort()
    .join('\n')
}

export function watchSkills(root: string, notify: () => void, onError: () => void) {
  let previous = snapshot(root)
  let pending: ReturnType<typeof setTimeout> | undefined
  let referencesChanged = false
  const schedule = () => {
    if (pending) return
    pending = setTimeout(() => {
      pending = undefined
      try {
        const next = snapshot(root)
        if (previous !== next || referencesChanged) notify()
        previous = next
        referencesChanged = false
      } catch {
        onError()
      }
    }, 80)
  }
  const watcher = watch(root, { recursive: true }, (_, filename) => {
    // A directory notification alone may be delivered at startup.
    const parts = filename?.split(sep) ?? []
    if (parts.length > 1 && !parts.some((part) => part.startsWith('.')) && parts.at(-1) !== 'SKILL.md')
      referencesChanged = true
    schedule()
  })
  watcher.on('error', onError)
  function localWrite(scopeChanged: boolean) {
    if (scopeChanged) notify()
    else schedule()
  }
  writes.on(root, localWrite)
  return () => {
    writes.off(root, localWrite)
    watcher.close()
    clearTimeout(pending)
  }
}
