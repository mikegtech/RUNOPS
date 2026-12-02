import { constants } from 'node:fs'
import { link, open, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

export async function privateJson(path: string): Promise<unknown> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const info = await file.stat()
    if (!info.isFile() || (info.mode & 0o777) !== 0o600 || info.uid !== process.getuid?.() || info.size > 128 * 1024) {
      throw new Error('Private workspace file unavailable')
    }
    return JSON.parse(await file.readFile('utf8'))
  } finally {
    await file.close()
  }
}

export function missingFile(error: unknown) {
  return (error as NodeJS.ErrnoException)?.code === 'ENOENT'
}

export async function createPrivateRecord(directory: string, path: string, value: unknown): Promise<boolean> {
  const temporary = join(directory, `record-${randomUUID()}.tmp`)
  try {
    await writeFile(temporary, JSON.stringify(value), { flag: 'wx', mode: 0o600, flush: true })
    try {
      await link(temporary, path)
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'EEXIST') return false
      throw error
    }
    const parent = await open(directory, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW)
    try {
      await parent.sync()
    } finally {
      await parent.close()
    }
    return true
  } finally {
    await unlink(temporary).catch(error => {
      if (!missingFile(error)) throw error
    })
  }
}
