import { join } from 'node:path'

export function sessionDirectory(storeId, number, root = '/data') {
  if (!/^[\w-]+$/.test(storeId) || !/^\+[1-9]\d{7,14}$/.test(number))
    throw new Error('Invalid WhatsApp session identity')
  return join(root, storeId, number.slice(1))
}

export function hasSessionCredentials(creds) {
  return creds?.registered === true || typeof creds?.me?.id === 'string'
}
