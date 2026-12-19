import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { workspaceDirectory } from '../../workspace.ts'

const compiling = new Map<string, Promise<void>>()
const execute = promisify(execFile)

// Compiled tools are shared within the installation. Their input and output travel over stdio.
export async function compiledLocalModel(name: 'rank' | 'summarize') {
  const directory = join(dirname(workspaceDirectory()), '.model-tools')
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  if (!lstatSync(directory).isDirectory()) throw Error('Invalid model tools directory')
  const binary = join(directory, name)
  const source = resolve('scripts', name + '.swift')
  const current = lstatSync(binary, { throwIfNoEntry: false })
  if (current && (!current.isFile() || current.nlink > 1)) throw Error('Invalid model tool')
  if (current && current.mtimeMs >= statSync(source).mtimeMs) return binary
  let compilation = compiling.get(binary)
  if (!compilation) {
    const temporary = binary + '.' + randomUUID() + '.tmp'
    compilation = execute('swiftc', ['-parse-as-library', source, '-o', temporary], { timeout: 45000 })
      .then(() => renameSync(temporary, binary))
      .finally(() => {
        compiling.delete(binary)
        rmSync(temporary, { force: true })
      })
    compiling.set(binary, compilation)
  }
  await compilation
  return binary
}

export function localModelProcess() {
  const cwd = workspaceDirectory()
  mkdirSync(cwd, { recursive: true, mode: 0o700 })
  return { cwd, env: { ...process.env, OPENPACKET_DATA: cwd } }
}
