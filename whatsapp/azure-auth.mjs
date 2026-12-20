import { BufferJSON, initAuthCreds, proto } from 'baileys'
import { createCipheriv, createDecipheriv, randomBytes, createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'

export function azureConfigured(env = process.env) {
  const names = ['AZURE_STORAGE_ACCOUNT', 'AZURE_STORAGE_CONTAINER', 'AZURE_STORAGE_SAS_TOKEN', 'WA_STORAGE_ENCRYPTION_KEY']
  const count = names.filter(n => env[n]).length
  if (count && count !== names.length) throw new Error('Incomplete Azure session storage configuration')
  return count === names.length
}

export async function azureAuth(storeId, number, localDir, env = process.env, log = () => {}, resetId) {
  if (!azureConfigured(env)) throw new Error('Azure session storage not configured')
  if (!/^[a-z0-9]{3,24}$/.test(env.AZURE_STORAGE_ACCOUNT) || !/^[a-z0-9-]{3,63}$/.test(env.AZURE_STORAGE_CONTAINER)) throw new Error('Invalid Azure storage identity')
  if (!/^[a-fA-F0-9]{64}$/.test(env.WA_STORAGE_ENCRYPTION_KEY)) throw new Error('WA_STORAGE_ENCRYPTION_KEY must be 64 hex characters')
  const key = Buffer.from(env.WA_STORAGE_ENCRYPTION_KEY, 'hex')
  const prefix = 'wa/' + createHash('sha256').update(storeId + ':' + number).digest('hex') + '/'
  const base = 'https://' + env.AZURE_STORAGE_ACCOUNT + '.blob.core.windows.net/' + env.AZURE_STORAGE_CONTAINER + '/'
  const sas = env.AZURE_STORAGE_SAS_TOKEN.replace(/^\?/, '')
  const url = name => base + prefix + encodeURIComponent(name) + '?' + sas
  async function request(method, name, body) {
    let res
    try {
      res = await fetch(url(name), { method, headers: { 'x-ms-version': '2023-11-03', ...(method === 'PUT' ? {'x-ms-blob-type':'BlockBlob','Content-Type':'application/octet-stream'} : {}) }, body, signal: AbortSignal.timeout(15000) })
    } catch { throw new Error('Azure session storage network failure') }
    if (res.status === 404 && (method === 'GET' || method === 'DELETE')) {
      if (res.headers.get('x-ms-error-code') === 'BlobNotFound') return null
    }
    if (!res.ok) throw new Error('Azure session storage HTTP ' + res.status + ' ' + (res.headers.get('x-ms-error-code') || 'Unknown'))
    return method === 'GET' ? Buffer.from(await res.arrayBuffer()) : null
  }
  function seal(name, value) {
    const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, iv)
    cipher.setAAD(Buffer.from(prefix + name))
    const data = Buffer.concat([cipher.update(JSON.stringify(value, BufferJSON.replacer)), cipher.final()])
    return Buffer.concat([iv, cipher.getAuthTag(), data])
  }
  async function get(name) {
    const data = await request('GET', name)
    if (!data) return null
    const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0,12))
    decipher.setAAD(Buffer.from(prefix + name))
    decipher.setAuthTag(data.subarray(12,28))
    return JSON.parse(Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString(), BufferJSON.reviver)
  }
  const put = (name, value) => request('PUT', name, seal(name, value))
  const del = name => request('DELETE', name)
  log('whatsapp.azure.read_metadata')
  if(resetId && await get('.reset')!==resetId){
    await put('.initialized',true)
    await del('creds.json')
    await put('.generation',randomBytes(12).toString('hex')+'-')
    await del('.revoked')
    await put('.reset',resetId)
  }
  let revoked = await get('.revoked')
  let creds = await get('creds.json')
  const migrated = await get('.initialized')
  if (!migrated && !creds && !revoked) {
    let files
    try { files = await readdir(localDir) } catch (e) { if (e.code !== 'ENOENT') throw e; files = [] }
    if (files.includes('.revoked')) { await put('.revoked', true); revoked = true }
    else if (files.includes('creds.json')) {
      const names = files.filter(n => n.endsWith('.json') && n !== 'creds.json')
      log('whatsapp.azure.migration_started', { count: names.length })
      for (let i = 0; i < names.length; i += 8) {
        await Promise.all(names.slice(i, i + 8).map(async name => {
          let value
          try { value = JSON.parse(await readFile(localDir + '/' + name, 'utf8'), BufferJSON.reviver) }
          catch { throw new Error('Local session key unreadable; migration stopped without deleting files') }
          await put(name, value)
        }))
        if (i % 80 === 0 || i + 8 >= names.length) log('whatsapp.azure.migration_progress', { completed: Math.min(i + 8, names.length), total: names.length })
      }
      creds = JSON.parse(await readFile(localDir + '/creds.json', 'utf8'), BufferJSON.reviver)
      await put('creds.json', creds)
    }
  }
  await put('.initialized', true)
  log('whatsapp.azure.metadata_ready', { hasCredentials: !!creds, revoked: !!revoked })
  // Each pairing has its own key namespace; revoked credentials are never reused.
  let generation = await get('.generation') || ''
  const state = {
    creds: creds || initAuthCreds(),
    keys: {
      async get(type, ids) {
        const result = {}
        await Promise.all(ids.map(async id => {
          const name = generation + (type + '-' + id + '.json').replace(/\//g, '__').replace(/:/g, '-')
          let value = await get(name)
          if (type === 'app-state-sync-key' && value) value = proto.Message.AppStateSyncKeyData.fromObject(value)
          result[id] = value
        }))
        return result
      },
      async set(data) {
        for (const [type, entries] of Object.entries(data)) for (const [id, value] of Object.entries(entries)) {
          const name = generation + (type + '-' + id + '.json').replace(/\//g, '__').replace(/:/g, '-')
          if (value == null) await del(name); else await put(name, value)
        }
      }
    }
  }
  return {
    state, revoked: !!revoked,
    saveCreds: () => put('creds.json', state.creds),
    async resetRevoked() {
      generation = randomBytes(12).toString('hex') + '-'
      await put('.generation', generation)
      await del('creds.json')
      state.creds = initAuthCreds()
      await del('.revoked')
    },
    async revoke() { await put('.revoked', true); await del('creds.json') }
  }
}
