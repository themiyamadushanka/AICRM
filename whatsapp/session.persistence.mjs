import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { useMultiFileAuthState } from 'baileys'
import { sessionDirectory } from './session.mjs'

test('uses the same persistent session directory after a worker restart', async () => {
  assert.equal(sessionDirectory('store-123', '+12025550100'), '/data/store-123/12025550100')

  const root = await mkdtemp(join(tmpdir(), 'relay-wa-session-'))
  const dir = sessionDirectory('store-123', '+12025550100', root)
  try {
    const first = await useMultiFileAuthState(dir)
    first.state.creds.registered = true
    await first.saveCreds()

    const restarted = await useMultiFileAuthState(dir)
    assert.equal(restarted.state.creds.registered, true)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('rejects unsafe values in the session path', () => {
  assert.throws(() => sessionDirectory('../other', '+12025550100'))
  assert.throws(() => sessionDirectory('store-123', 'not-a-phone'))
})
