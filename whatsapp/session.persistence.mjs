import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import test from 'node:test'
import { useMultiFileAuthState } from 'baileys'
import { hasSessionCredentials, sessionDirectory } from './session.mjs'

test('uses the same persistent session directory after a worker restart', async () => {
  assert.equal(sessionDirectory('store-123', '+12025550100'), '/data/store-123/12025550100')

  const root = await mkdtemp(join(tmpdir(), 'relay-wa-session-'))
  const dir = sessionDirectory('store-123', '+12025550100', root)
  try {
    const first = await useMultiFileAuthState(dir)
    first.state.creds.registered = true
    first.state.creds.me = { id: '12025550100@s.whatsapp.net' }
    await first.saveCreds()
    await first.state.keys.set({
      'pre-key': { 1: Buffer.from([1, 2, 3]) },
    })

    const restored = JSON.parse(
      execFileSync(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          "import { useMultiFileAuthState } from 'baileys'; const { state } = await useMultiFileAuthState(process.env.SESSION_DIR); const keys = await state.keys.get('pre-key', ['1']); console.log(JSON.stringify({ registered: state.creds.registered, me: state.creds.me, key: [...keys['1']] }));",
        ],
        {
          cwd: process.cwd(),
          env: { ...process.env, SESSION_DIR: dir },
          encoding: 'utf8',
        },
      ),
    )
    assert.equal(restored.registered, true)
    assert.equal(restored.me.id, '12025550100@s.whatsapp.net')
    assert.deepEqual(restored.key, [1, 2, 3])
    assert.equal(hasSessionCredentials(restored), true)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('rejects unsafe values in the session path', () => {
  assert.throws(() => sessionDirectory('../other', '+12025550100'))
  assert.throws(() => sessionDirectory('store-123', 'not-a-phone'))
})

test('only enables QR pairing when there is no restorable session identity', () => {
  assert.equal(hasSessionCredentials({ registered: false }), false)
  assert.equal(
    hasSessionCredentials({ registered: false, me: { id: 'paired@s.whatsapp.net' } }),
    true,
  )
})
test('a fresh pairing clears old credentials exactly once', async () => {
  const { resetLocal } = await import('./session.mjs')
  const root = await mkdtemp(join(tmpdir(), 'relay-reset-'))
  const dir = sessionDirectory('store', '+12025550100', root)
  try {
    await resetLocal(dir, 'one')
    const auth = await useMultiFileAuthState(dir)
    auth.state.creds.registered = true
    await auth.saveCreds()
    await resetLocal(dir, 'one')
    assert.equal((await useMultiFileAuthState(dir)).state.creds.registered, true)
    await resetLocal(dir, 'two')
    assert.equal((await useMultiFileAuthState(dir)).state.creds.registered, false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('encrypted cloud session survives restart until a new pairing is requested', async (t) => {
  const { azureAuth } = await import('./azure-auth.mjs')
  const blobs = new Map()
  t.mock.method(globalThis, 'fetch', async (url, { method, body }) => {
    if (method === 'PUT') blobs.set(url, body)
    else if (!blobs.has(url))
      return new Response(null, { status: 404, headers: { 'x-ms-error-code': 'BlobNotFound' } })
    else if (method === 'DELETE') blobs.delete(url)
    return new Response(method === 'GET' ? blobs.get(url) : null)
  })
  const load = (id) =>
    azureAuth(
      'store',
      '+12025550100',
      'unused',
      {
        AZURE_STORAGE_ACCOUNT: 'example',
        AZURE_STORAGE_CONTAINER: 'test',
        AZURE_STORAGE_SAS_TOKEN: 'test',
        WA_STORAGE_ENCRYPTION_KEY: 'aa'.repeat(32),
      },
      undefined,
      id,
    )
  const first = await load('one')
  first.state.creds.registered = true
  await first.saveCreds()
  await first.state.keys.set({ 'pre-key': { 1: Buffer.from([1]) } })
  assert.equal((await load('one')).state.creds.registered, true)
  const next = await load('two')
  assert.equal(next.state.creds.registered, false)
  assert.equal((await next.state.keys.get('pre-key', ['1']))['1'], null)
})
