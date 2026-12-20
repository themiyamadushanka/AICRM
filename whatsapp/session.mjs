import { join } from 'node:path'

export function sessionDirectory(storeId, number, root = '/data') {
  if (!/^[\w-]+$/.test(storeId) || !/^\+[1-9]\d{7,14}$/.test(number))
    throw new Error('Invalid WhatsApp session identity')
  return join(root, storeId, number.slice(1))
}

export function hasSessionCredentials(creds) {
  return creds?.registered === true || typeof creds?.me?.id === 'string'
}

import { readFile, rm, mkdir, writeFile } from 'node:fs/promises'
export async function resetLocal(dir, resetId) {
  if (!resetId) return
  const marker = dir + '/.reset'
  const current = await readFile(marker, 'utf8').catch((e) => {
    if (e.code !== 'ENOENT') throw e
  })
  if (current === resetId) return
  await rm(dir, { recursive: true, force: true })
  await mkdir(dir, { recursive: true, mode: 0o700 })
  await writeFile(marker, resetId, { mode: 0o600 })
}
